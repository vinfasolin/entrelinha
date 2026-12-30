import { z } from 'zod';
import { stateOf, zipField } from '../shipping/zip.js';

const text = (max: number, message: string) => z.string({ error: message }).trim().min(1, message).max(max, `Use até ${max} caracteres.`);

const fields = {
  zip: zipField,
  street: text(160, 'Informe a rua.'),
  number: text(20, 'Informe o número.'),
  complement: z.string().trim().max(80, 'Use até 80 caracteres.').default(''),
  district: text(80, 'Informe o bairro.'),
  city: text(80, 'Informe a cidade.'),
  state: z
    .string({ error: 'Informe a UF.' })
    .trim()
    .toUpperCase()
    .regex(/^(A[CLPM]|BA|CE|DF|ES|GO|M[AGST]|P[ABEIR]|R[JNORS]|S[CEP]|TO)$/, 'UF inválida.'),
};
const stateMatches = (v: { zip: string; state: string }) => stateOf(v.zip) === v.state;
const mismatch = { path: ['state'], message: 'A UF não corresponde ao CEP.' };

export const addressSchema = z.object(fields).refine(stateMatches, mismatch);
export const savedAddressSchema = z
  .object({ label: text(30, 'Dê um nome ao endereço.'), ...fields })
  .refine(stateMatches, mismatch);

export type Address = z.infer<typeof addressSchema>;
export type SavedAddressInput = z.infer<typeof savedAddressSchema>;
