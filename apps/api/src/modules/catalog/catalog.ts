import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../../db/pool.js';
import { notFound } from '../../http/errors.js';

const SELECT_PRODUCTS = `
  SELECT p.slug, p.name, p.category, p.description, p.composition, p.care,
         p.price_cents AS "priceCents", p.illustration, p.color,
         json_agg(json_build_object('id', v.id, 'size', v.size, 'stock', v.stock)
                  ORDER BY v.position) AS variants
  FROM products p JOIN product_variants v ON v.product_id = p.id
  WHERE p.active`;

/** Lista fechada: a ordenação nunca é montada com texto do cliente. */
const ORDER_BY = {
  featured: 'p.id',
  price_asc: 'p.price_cents, p.id',
  price_desc: 'p.price_cents DESC, p.id',
  name: 'p.name, p.id',
};

const listQuery = z.object({
  category: z.enum(['vestuario', 'acessorios']).optional(),
  q: z.string().trim().max(80).default(''),
  sort: z.enum(Object.keys(ORDER_BY) as (keyof typeof ORDER_BY)[]).default('featured'),
});

const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&');

export function catalogRoutes(db: Db): Router {
  const router = Router();

  router.get('/products', async (req, res) => {
    const { category, q, sort } = listQuery.parse(req.query);
    const { rows } = await db.query(
      `${SELECT_PRODUCTS} AND ($1::text IS NULL OR p.category = $1)
         AND unaccent(p.name || ' ' || p.description || ' ' || p.composition) ILIKE unaccent($2)
       GROUP BY p.id ORDER BY ${ORDER_BY[sort]}`,
      [category ?? null, `%${escapeLike(q)}%`],
    );
    res.json({ data: rows });
  });

  router.get('/products/:slug', async (req, res) => {
    const { rows } = await db.query(`${SELECT_PRODUCTS} AND p.slug = $1 GROUP BY p.id`, [req.params.slug]);
    if (!rows[0]) throw notFound('Produto');
    res.json({ data: rows[0] });
  });

  return router;
}
