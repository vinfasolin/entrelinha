import { readFileSync } from 'node:fs';
import type { JsonObject } from 'swagger-ui-express';

/** Contrato da API, servido em JSON e como página navegável. */
export const openapi: JsonObject = JSON.parse(
  readFileSync(new URL('../../../../contract/openapi.json', import.meta.url), 'utf8'),
);
