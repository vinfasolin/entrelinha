import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Db } from '../../db/pool.js';
import { AppError } from '../../http/errors.js';
import type { AddressLookup } from './address-lookup.js';
import { quote } from './rates.js';
import { zipField } from './zip.js';

const quoteQuery = z.object({
  zip: zipField,
  /** "variante:quantidade", separados por vírgula. */
  items: z
    .string({ error: 'Informe os itens.' })
    .regex(/^\d{1,9}:\d{1,2}(,\d{1,9}:\d{1,2}){0,19}$/, 'Use o formato variante:quantidade.')
    .transform((raw) => raw.split(',').map((item) => item.split(':').map(Number) as [number, number])),
});

export function shippingRoutes(db: Db, addresses: AddressLookup, lookupsPerMinute: number): Router {
  const router = Router();

  router.get(
    '/shipping/address/:zip',
    // Cada consulta pode virar uma chamada a um serviço público: não deixa abusar dele.
    rateLimit({
      windowMs: 60_000,
      limit: lookupsPerMinute,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: { code: 'rate_limited', message: 'Muitas consultas. Preencha o endereço ou aguarde um minuto.' } },
    }),
    async (req, res) => {
      const { zip } = z.object({ zip: zipField }).parse(req.params);
      res.json({ data: await addresses.find(zip) });
    },
  );

  router.get('/shipping/quote', async (req, res) => {
    const { zip, items } = quoteQuery.parse(req.query);
    const { rows } = await db.query<{ id: number; weight_grams: number }>(
      `SELECT v.id, p.weight_grams FROM product_variants v JOIN products p ON p.id = v.product_id
       WHERE v.id = ANY($1::int[]) AND p.active`,
      [items.map(([id]) => id)],
    );
    const weights = new Map(rows.map((r) => [r.id, r.weight_grams]));
    if (items.some(([id]) => !weights.has(id))) {
      throw new AppError(422, 'product_unavailable', 'Um dos itens não está mais disponível.');
    }
    const grams = items.reduce((sum, [id, quantity]) => sum + weights.get(id)! * quantity, 0);
    res.json({ data: quote(zip, grams) });
  });

  return router;
}
