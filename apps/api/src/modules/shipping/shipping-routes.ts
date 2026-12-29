import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { AddressLookup } from './address-lookup.js';
import type { Freight } from './freight.js';
import { zipField } from './zip.js';

const quoteQuery = z.object({
  zip: zipField,
  /** "variante:quantidade", separados por vírgula. */
  items: z
    .string({ error: 'Informe os itens.' })
    .regex(/^\d{1,9}:\d{1,2}(,\d{1,9}:\d{1,2}){0,19}$/, 'Use o formato variante:quantidade.')
    .transform((raw) => raw.split(',').map((item) => item.split(':').map(Number)))
    .transform((pairs) => pairs.map(([variantId, quantity]) => ({ variantId: variantId!, quantity: quantity! }))),
});

export function shippingRoutes(freight: Freight, addresses: AddressLookup, lookupsPerMinute: number): Router {
  const router = Router();
  // Cada consulta pode virar uma chamada a um serviço externo: não deixa abusar dele.
  const limit = (message: string) =>
    rateLimit({
      windowMs: 60_000,
      limit: lookupsPerMinute,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: { code: 'rate_limited', message } },
    });

  router.get(
    '/shipping/address/:zip',
    limit('Muitas consultas. Preencha o endereço ou aguarde um minuto.'),
    async (req, res) => {
      const { zip } = z.object({ zip: zipField }).parse(req.params);
      res.json({ data: await addresses.find(zip) });
    },
  );

  router.get('/shipping/quote', limit('Muitas cotações. Aguarde um minuto.'), async (req, res) => {
    const { zip, items } = quoteQuery.parse(req.query);
    res.json({ data: await freight.quote(zip, items) });
  });

  return router;
}
