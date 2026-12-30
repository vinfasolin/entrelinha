import { withTransaction, type Db, type Queryable, type Tx } from '../../db/pool.js';
import { AppError, notFound } from '../../http/errors.js';
import type { Address, SavedAddressInput } from './address-schema.js';

export interface SavedAddress extends SavedAddressInput {
  id: string;
  isDefault: boolean;
}

const LIMIT = 10;
const COLUMNS = 'id, label, zip, street, number, complement, district, city, state, is_default AS "isDefault"';
const values = (a: SavedAddressInput) => [a.label, a.zip, a.street, a.number, a.complement, a.district, a.city, a.state];

/** Endereços de cada conta. Toda consulta filtra pelo dono: o de outra pessoa responde 404. */
export class AddressBook {
  constructor(private readonly db: Db) {}

  async list(userId: string): Promise<SavedAddress[]> {
    const { rows } = await this.db.query<SavedAddress>(
      `SELECT ${COLUMNS} FROM addresses WHERE user_id = $1 ORDER BY is_default DESC, created_at, id`,
      [userId],
    );
    return rows;
  }

  /** O primeiro endereço da conta vira o padrão. */
  async add(userId: string, input: SavedAddressInput): Promise<SavedAddress> {
    return this.change(userId, async (tx) => {
      const { rows } = await tx.query<{ total: number }>('SELECT count(*)::int AS total FROM addresses WHERE user_id = $1', [userId]);
      const { total } = rows[0]!;
      if (total >= LIMIT) {
        throw new AppError(409, 'address_limit', `Você já tem ${LIMIT} endereços. Exclua um para salvar outro.`);
      }
      return insert(tx, userId, input, total === 0);
    });
  }

  async update(userId: string, id: string, input: SavedAddressInput): Promise<SavedAddress> {
    const { rows } = await this.db.query<SavedAddress>(
      `UPDATE addresses SET label = $3, zip = $4, street = $5, number = $6, complement = $7, district = $8, city = $9, state = $10
       WHERE id = $1 AND user_id = $2 RETURNING ${COLUMNS}`,
      [id, userId, ...values(input)],
    );
    if (!rows[0]) throw notFound('Endereço');
    return rows[0];
  }

  async makeDefault(userId: string, id: string): Promise<SavedAddress> {
    return this.change(userId, async (tx) => {
      // Primeiro libera a vaga: o índice único não aceita dois padrões nem por um instante.
      await tx.query('UPDATE addresses SET is_default = false WHERE user_id = $1 AND is_default AND id <> $2', [userId, id]);
      const { rows } = await tx.query<SavedAddress>(
        `UPDATE addresses SET is_default = true WHERE id = $1 AND user_id = $2 RETURNING ${COLUMNS}`,
        [id, userId],
      );
      if (!rows[0]) throw notFound('Endereço');
      return rows[0];
    });
  }

  /** Ao excluir o padrão, o mais recente assume o lugar. */
  async remove(userId: string, id: string): Promise<void> {
    await this.change(userId, async (tx) => {
      const { rows } = await tx.query('DELETE FROM addresses WHERE id = $1 AND user_id = $2 RETURNING is_default', [id, userId]);
      if (!rows[0]) throw notFound('Endereço');
      if (rows[0].is_default) {
        await tx.query(
          `UPDATE addresses SET is_default = true
           WHERE id = (SELECT id FROM addresses WHERE user_id = $1 ORDER BY created_at DESC, id LIMIT 1)`,
          [userId],
        );
      }
    });
  }

  /** Uma mudança por vez em cada conta: a trava fica na linha da pessoa. */
  private change<T>(userId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
    return withTransaction(this.db, async (tx) => {
      await tx.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
      return work(tx);
    });
  }
}

async function insert(tx: Queryable, userId: string, input: SavedAddressInput, isDefault: boolean): Promise<SavedAddress> {
  const { rows } = await tx.query(
    `INSERT INTO addresses (user_id, is_default, label, zip, street, number, complement, district, city, state)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${COLUMNS}`,
    [userId, isDefault, ...values(input)],
  );
  return rows[0];
}

/** Dentro da transação do pedido: guarda o telefone e, na primeira compra, o endereço como padrão. */
export async function rememberCustomer(tx: Queryable, userId: string, phone: string, address: Address): Promise<void> {
  // Também trava a linha da conta, como as mudanças de endereço.
  await tx.query('UPDATE users SET phone = $2 WHERE id = $1', [userId, phone]);
  const { rowCount } = await tx.query('SELECT 1 FROM addresses WHERE user_id = $1 LIMIT 1', [userId]);
  if (!rowCount) await insert(tx, userId, { label: 'Principal', ...address }, true);
}
