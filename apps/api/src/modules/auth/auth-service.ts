import { createHash, randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { z } from 'zod';
import { withTransaction, type Db } from '../../db/pool.js';
import { AppError } from '../../http/errors.js';
import { hashPassword, verifyPassword } from './password.js';

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'customer' | 'admin';
  /** Nulo até a primeira compra. */
  phone: string | null;
}

export const SESSION_COOKIE = 'entrelinha_session';
export const SESSION_DAYS = 7;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
/** Comparado quando o e-mail não existe, para o tempo de resposta não revelar isso. */
const decoy = hashPassword(randomBytes(16).toString('hex'));

function sessionToken(req: Request): string | undefined {
  return req.get('Cookie')?.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
}

export class AuthService {
  constructor(private readonly db: Db) {}

  async register(input: { name: string; email: string; password: string }): Promise<User> {
    const { rows } = await this.db.query<User>(
      `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING RETURNING id, name, email, role, phone`,
      [input.name, input.email, await hashPassword(input.password)],
    );
    if (!rows[0]) throw new AppError(409, 'email_taken', 'Já existe uma conta com este e-mail.');
    return rows[0];
  }

  async login(email: string, password: string): Promise<User> {
    const { rows } = await this.db.query<User & { password_hash: string }>(
      'SELECT id, name, email, role, phone, password_hash FROM users WHERE email = $1',
      [email],
    );
    const valid = await verifyPassword(password, rows[0]?.password_hash ?? (await decoy));
    if (!rows[0] || !valid) throw new AppError(401, 'invalid_credentials', 'E-mail ou senha incorretos.');
    const { password_hash: _, ...user } = rows[0];
    return user;
  }

  async updateProfile(id: string, { name, phone }: { name: string; phone: string | null }): Promise<User> {
    const { rows } = await this.db.query<User>(
      'UPDATE users SET name = $2, phone = $3 WHERE id = $1 RETURNING id, name, email, role, phone',
      [id, name, phone],
    );
    return rows[0]!;
  }

  async confirmPassword(id: string, password: string): Promise<void> {
    const { rows } = await this.db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [id]);
    if (!(await verifyPassword(password, rows[0]!.password_hash))) {
      throw new z.ZodError([{ code: 'custom', path: ['currentPassword'], message: 'Senha atual incorreta.', input: undefined }]);
    }
  }

  async changeEmail(id: string, email: string): Promise<User> {
    try {
      const { rows } = await this.db.query<User>(
        'UPDATE users SET email = $2 WHERE id = $1 RETURNING id, name, email, role, phone', [id, email],
      );
      return rows[0]!;
    } catch (error) {
      // Quem decide é o índice único: consultar antes deixaria passar duas trocas simultâneas.
      if ((error as { code?: string }).code !== '23505') throw error;
      throw new AppError(409, 'email_taken', 'Já existe uma conta com este e-mail.');
    }
  }

  /** Encerra as outras sessões: quem troca a senha pode estar expulsando alguém. */
  async changePassword(req: Request, id: string, password: string): Promise<void> {
    const hash = await hashPassword(password);
    await withTransaction(this.db, async (tx) => {
      await tx.query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, hash]);
      await tx.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [id, sha256(sessionToken(req) ?? '')]);
    });
  }

  async openSession(user: User): Promise<string> {
    const token = randomBytes(32).toString('hex');
    await this.db.query('DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()', [user.id]);
    await this.db.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + $3 * interval '1 day')`,
      [sha256(token), user.id, SESSION_DAYS],
    );
    return token;
  }

  async closeSession(req: Request): Promise<void> {
    const token = sessionToken(req);
    if (token) await this.db.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
  }

  /** Quem está fazendo a requisição, ou null para visitantes. */
  async user(req: Request): Promise<User | null> {
    const token = sessionToken(req);
    if (!token) return null;
    const { rows } = await this.db.query<User>(
      `SELECT u.id, u.name, u.email, u.role, u.phone FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [sha256(token)],
    );
    return rows[0] ?? null;
  }

  async requireUser(req: Request): Promise<User> {
    const user = await this.user(req);
    if (!user) throw new AppError(401, 'unauthenticated', 'Entre na sua conta para continuar.');
    return user;
  }

  async requireAdmin(req: Request): Promise<User> {
    const user = await this.requireUser(req);
    if (user.role !== 'admin') throw new AppError(403, 'forbidden', 'Você não tem acesso a esta área.');
    return user;
  }
}
