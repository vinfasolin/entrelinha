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

const listQuery = z.object({ category: z.enum(['vestuario', 'acessorios']).optional() });

export function catalogRoutes(db: Db): Router {
  const router = Router();

  router.get('/products', async (req, res) => {
    const { category } = listQuery.parse(req.query);
    const { rows } = await db.query(
      `${SELECT_PRODUCTS} AND ($1::text IS NULL OR p.category = $1) GROUP BY p.id ORDER BY p.id`,
      [category ?? null],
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
