import { stateOf } from './zip.js';

export type ShippingService = 'economy' | 'express';
export interface ShippingOption {
  service: ShippingService;
  name: string;
  priceCents: number;
  /** Dias úteis. */
  days: number;
}

/**
 * Tabela própria, com valores estimados e origem em São Paulo. Os Correios só
 * cotam por API para clientes com contrato.
 */
const ZONES = [
  { states: ['SP'], economy: { price: 1290, days: 4 }, express: { price: 1990, days: 1 } },
  { states: ['RJ', 'MG', 'ES', 'PR', 'SC', 'RS'], economy: { price: 1790, days: 6 }, express: { price: 2990, days: 2 } },
  { states: ['DF', 'GO', 'MT', 'MS'], economy: { price: 2190, days: 8 }, express: { price: 3690, days: 3 } },
  { states: ['BA', 'SE', 'AL', 'PE', 'PB', 'RN', 'CE', 'PI', 'MA'], economy: { price: 2490, days: 10 }, express: { price: 4290, days: 4 } },
  { states: ['PA', 'AP', 'AM', 'RR', 'AC', 'RO', 'TO'], economy: { price: 2990, days: 13 }, express: { price: 5290, days: 6 } },
];
const NAMES = { economy: 'Econômica', express: 'Expressa' };
/** O preço base cobre 500 g; cada 500 g a mais, ou fração, soma este valor. */
const EXTRA_CENTS = { economy: 300, express: 600 };
const STEP_GRAMS = 500;

export function quote(zip: string, grams: number): ShippingOption[] {
  const state = stateOf(zip);
  const zone = ZONES.find((z) => z.states.includes(state ?? ''));
  if (!zone) return [];
  const extraSteps = Math.max(0, Math.ceil(grams / STEP_GRAMS) - 1);
  return (['economy', 'express'] as const).map((service) => ({
    service,
    name: NAMES[service],
    priceCents: zone[service].price + extraSteps * EXTRA_CENTS[service],
    days: zone[service].days,
  }));
}
