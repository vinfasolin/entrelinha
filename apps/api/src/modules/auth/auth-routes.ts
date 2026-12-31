import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { digits, emailField, nameField } from '../../http/fields.js';
import { missingRules } from './password-rules.js';
import { SESSION_COOKIE, SESSION_DAYS, type AuthService, type User } from './auth-service.js';

const newPassword = z
  .string({ error: 'Informe uma senha.' })
  .max(128, 'Use até 128 caracteres.')
  .superRefine((password, ctx) => {
    const missing = missingRules(password);
    if (missing.length) ctx.addIssue({ code: 'custom', message: `Falta na senha: ${missing.join(', ')}.` });
  });
const registerSchema = z.object({
  name: nameField,
  email: emailField,
  password: newPassword,
});
const loginSchema = z.object({ email: emailField, password: z.string({ error: 'Informe sua senha.' }).min(1, 'Informe sua senha.').max(128, 'Use até 128 caracteres.') });

const profileSchema = z.object({ name: nameField, phone: digits(/^\d{10,11}$/, 'Informe o telefone com DDD.').nullable() });
/** Trocar o que dá acesso à conta exige a senha atual, mesmo com a sessão aberta. */
const currentPassword = z.string({ error: 'Informe sua senha atual.' }).min(1, 'Informe sua senha atual.').max(128, 'Use até 128 caracteres.');
const emailSchema = z.object({ email: emailField, currentPassword });
const passwordSchema = z.object({ currentPassword, newPassword });

const publicUser = ({ name, email, role, phone }: User) => ({ name, email, role, phone });

export function authRoutes(auth: AuthService, options: { cookieSecure: boolean; attemptsPerMinute: number }): Router {
  const router = Router();
  // HttpOnly tira o token do alcance do JavaScript; SameSite bloqueia envio por outros sites.
  const cookie = { httpOnly: true, sameSite: 'lax', secure: options.cookieSecure, path: '/api' } as const;
  const attempts = rateLimit({
    windowMs: 60_000,
    limit: options.attemptsPerMinute,
    standardHeaders: false,
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'Muitas tentativas. Aguarde um minuto.' } },
  });

  async function respond(res: Response, status: number, user: User) {
    const token = await auth.openSession(user);
    res.cookie(SESSION_COOKIE, token, { ...cookie, maxAge: SESSION_DAYS * 86_400_000 });
    res.status(status).json({ data: publicUser(user) });
  }

  router.post('/auth/register', attempts, async (req, res) => {
    await respond(res, 201, await auth.register(registerSchema.parse(req.body)));
  });

  router.post('/auth/login', attempts, async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    await respond(res, 200, await auth.login(email, password));
  });

  router.post('/auth/logout', async (req, res) => {
    await auth.closeSession(req);
    res.clearCookie(SESSION_COOKIE, cookie).status(204).end();
  });

  router.get('/auth/me', async (req, res) => {
    const user = await auth.user(req);
    res.json({ data: user && publicUser(user) });
  });

  router.put('/auth/me', async (req, res) => {
    const user = await auth.requireUser(req);
    res.json({ data: publicUser(await auth.updateProfile(user.id, profileSchema.parse(req.body))) });
  });

  router.put('/auth/email', attempts, async (req, res) => {
    const user = await auth.requireUser(req);
    const { email, currentPassword } = emailSchema.parse(req.body);
    await auth.confirmPassword(user.id, currentPassword);
    res.json({ data: publicUser(await auth.changeEmail(user.id, email)) });
  });

  router.put('/auth/password', attempts, async (req, res) => {
    const user = await auth.requireUser(req);
    const input = passwordSchema.parse(req.body);
    await auth.confirmPassword(user.id, input.currentPassword);
    await auth.changePassword(req, user.id, input.newPassword);
    res.status(204).end();
  });

  return router;
}
