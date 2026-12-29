import { readFileSync } from 'node:fs';

/** Contrato único, servido pelas duas implementações da API. */
export const openapi: unknown = JSON.parse(
  readFileSync(new URL('../../../../contract/openapi.json', import.meta.url), 'utf8'),
);
