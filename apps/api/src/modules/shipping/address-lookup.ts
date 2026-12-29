import type { Logger } from 'pino';
import { AppError } from '../../http/errors.js';
import { stateOf } from './zip.js';

export interface Address {
  zip: string; street: string; district: string; city: string; state: string;
}
/** null: o serviço respondeu que o CEP não existe. */
type Source = (zip: string, fetcher: typeof fetch) => Promise<Address | null>;

const TIMEOUT_MS = 3000;
const CACHE_LIMIT = 1000;
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

const viaCep: Source = async (zip, fetcher) => {
  const res = await fetcher(`https://viacep.com.br/ws/${zip}/json/`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`ViaCEP respondeu ${res.status}`);
  const body = (await res.json()) as Record<string, unknown>;
  if (body.erro) return null;
  return { zip, street: text(body.logradouro), district: text(body.bairro), city: text(body.localidade), state: text(body.uf) };
};
const brasilApi: Source = async (zip, fetcher) => {
  const res = await fetcher(`https://brasilapi.com.br/api/cep/v1/${zip}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`BrasilAPI respondeu ${res.status}`);
  const body = (await res.json()) as Record<string, unknown>;
  return { zip, street: text(body.street), district: text(body.neighborhood), city: text(body.city), state: text(body.state) };
};

/** Consulta serviços públicos e gratuitos. O segundo só é usado se o primeiro falhar. */
export class AddressLookup {
  private readonly cache = new Map<string, Address>();

  constructor(
    private readonly log: Logger,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async find(zip: string): Promise<Address> {
    const cached = this.cache.get(zip);
    if (cached) return cached;
    for (const source of [viaCep, brasilApi]) {
      try {
        const address = await source(zip, this.fetcher);
        if (!address) throw new AppError(404, 'zip_not_found', 'CEP não encontrado. Confira o número ou preencha o endereço.');
        // Dado externo só é aceito se fizer sentido para o CEP pedido.
        if (!address.city || address.state !== stateOf(zip)) throw new Error('endereço incompatível com o CEP');
        if (this.cache.size >= CACHE_LIMIT) this.cache.clear();
        this.cache.set(zip, address);
        return address;
      } catch (error) {
        if (error instanceof AppError) throw error;
        this.log.warn({ err: error }, 'consulta de CEP falhou');
      }
    }
    throw new AppError(502, 'address_unavailable', 'Não deu para buscar o endereço agora. Preencha os campos.');
  }
}
