import { z } from 'zod';
import type { Parcel, ShippingOption } from './freight.js';

/** Serviços dos Correios no Melhor Envio. */
const SERVICES = { 1: 'economy', 2: 'express' } as const;

const amount = z.coerce.number().positive();
const days = z.coerce.number().int().positive();
const responseSchema = z.array(
  z.object({
    id: z.number(),
    name: z.string(),
    // Ausentes quando o serviço não atende o trecho ou o pacote; nesse caso vem "error".
    custom_price: amount.optional(),
    custom_delivery_time: days.optional(),
    error: z.string().nullish(),
  }),
);

export interface MelhorEnvioOptions {
  baseUrl: string;
  token: string;
  /** Exigido pela documentação no User-Agent. */
  contact: string;
  originZip: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class MelhorEnvio {
  constructor(private readonly options: MelhorEnvioOptions) {}

  async quote(zip: string, parcels: Parcel[]): Promise<ShippingOption[]> {
    const { baseUrl, token, contact, originZip, timeoutMs = 5000, fetch: request = fetch } = this.options;
    const response = await request(`${baseUrl}/api/v2/me/shipment/calculate`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'User-Agent': `Entrelinha (${contact})`,
      },
      // Só CEP, medidas e valor: nenhum dado de quem compra sai daqui.
      body: JSON.stringify({
        from: { postal_code: originZip },
        to: { postal_code: zip },
        products: parcels.map((p) => ({
          id: String(p.id),
          width: p.widthCm,
          height: p.heightCm,
          length: p.lengthCm,
          weight: p.grams / 1000,
          insurance_value: p.priceCents / 100,
          quantity: p.quantity,
        })),
        options: { receipt: false, own_hand: false },
        services: Object.keys(SERVICES).join(','),
      }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`Melhor Envio respondeu ${response.status}`);
    const quotes = responseSchema.parse(await response.json());
    const options = quotes.flatMap((q): ShippingOption[] => {
      const service = SERVICES[q.id as keyof typeof SERVICES];
      if (!service || q.error || !q.custom_price || !q.custom_delivery_time) return [];
      return [{ service, name: q.name, priceCents: Math.round(q.custom_price * 100), days: q.custom_delivery_time, source: 'melhor-envio' }];
    });
    if (!options.length) throw new Error('Melhor Envio não devolveu nenhum serviço');
    return options.sort((a, b) => a.priceCents - b.priceCents);
  }
}
