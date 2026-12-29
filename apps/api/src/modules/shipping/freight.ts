import type { Logger } from 'pino';
import type { Db } from '../../db/pool.js';
import { AppError } from '../../http/errors.js';
import type { MelhorEnvio } from './melhor-envio.js';
import { estimate } from './rates.js';

export type ShippingService = 'economy' | 'express';
export interface ShippingOption {
  service: ShippingService;
  name: string;
  priceCents: number;
  /** Dias úteis. */
  days: number;
  source: 'melhor-envio' | 'estimate';
}
/** Uma peça embalada e quantas vão no pedido. */
export interface Parcel {
  id: number; widthCm: number; heightCm: number; lengthCm: number; grams: number; priceCents: number; quantity: number;
}

const CACHE_MS = 10 * 60_000;
const CACHE_LIMIT = 1000;
/** Depois de uma falha, usa a estimativa por este tempo em vez de fazer cada cliente esperar. */
const COOLDOWN_MS = 30_000;

/** Cota na transportadora. Sem token, ou se ela falhar, usa a tabela estimada: a venda não para. */
export class Freight {
  private readonly cache = new Map<string, { options: ShippingOption[]; until: number }>();
  private retryAt = 0;

  constructor(
    private readonly db: Db,
    private readonly log: Logger,
    private readonly carrier?: MelhorEnvio,
  ) {}

  async quote(zip: string, items: { variantId: number; quantity: number }[]): Promise<ShippingOption[]> {
    const parcels = await this.parcels(items);
    const fallback = () => estimate(zip, parcels.reduce((sum, p) => sum + p.grams * p.quantity, 0));
    if (!this.carrier) return fallback();

    // A cotação vista na sacola vale também ao fechar o pedido, logo depois.
    const key = JSON.stringify([zip, parcels]);
    const cached = this.cache.get(key);
    if (cached && cached.until > Date.now()) return cached.options;
    if (Date.now() < this.retryAt) return fallback();
    try {
      const options = await this.carrier.quote(zip, parcels);
      if (this.cache.size >= CACHE_LIMIT) this.cache.clear();
      this.cache.set(key, { options, until: Date.now() + CACHE_MS });
      return options;
    } catch (error) {
      this.retryAt = Date.now() + COOLDOWN_MS;
      this.log.warn({ err: error }, 'cotação de frete falhou, usando a estimativa');
      return fallback();
    }
  }

  private async parcels(items: { variantId: number; quantity: number }[]): Promise<Parcel[]> {
    const { rows } = await this.db.query<Omit<Parcel, 'quantity'>>(
      `SELECT v.id, p.width_cm AS "widthCm", p.height_cm AS "heightCm", p.length_cm AS "lengthCm",
              p.weight_grams AS grams, p.price_cents AS "priceCents"
       FROM product_variants v JOIN products p ON p.id = v.product_id
       WHERE v.id = ANY($1::int[]) AND p.active ORDER BY v.id`,
      [items.map((i) => i.variantId)],
    );
    const quantities = new Map(items.map((i) => [i.variantId, i.quantity]));
    if (rows.length !== quantities.size) {
      throw new AppError(422, 'product_unavailable', 'Um dos itens não está mais disponível.');
    }
    return rows.map((r) => ({ ...r, quantity: quantities.get(r.id)! }));
  }
}
