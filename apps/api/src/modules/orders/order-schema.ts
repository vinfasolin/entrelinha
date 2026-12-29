import { z } from 'zod';
import { digits, emailField, nameField } from '../../http/fields.js';
import { stateOf, zipField } from '../shipping/zip.js';

const text = (max: number, message: string) => z.string({ error: message }).trim().min(1, message).max(max);
export const createOrderSchema = z.object({
  customer: z.object({
    name: nameField,
    email: emailField,
    phone: digits(/^\d{10,11}$/, 'Informe o telefone com DDD.'),
  }),
  shipping: z.object({
    zip: zipField,
    street: text(160, 'Informe a rua.'),
    number: text(20, 'Informe o número.'),
    complement: z.string().trim().max(80).default(''),
    district: text(80, 'Informe o bairro.'),
    city: text(80, 'Informe a cidade.'),
    state: z
      .string({ error: 'Informe a UF.' })
      .trim()
      .toUpperCase()
      .regex(/^(A[CLPM]|BA|CE|DF|ES|GO|M[AGST]|P[ABEIR]|R[JNORS]|S[CEP]|TO)$/, 'UF inválida.'),
  }).refine((v) => stateOf(v.zip) === v.state, { path: ['state'], message: 'A UF não corresponde ao CEP.' }),
  /** Só o serviço vem do cliente. O valor do frete é calculado aqui. */
  delivery: z.enum(['economy', 'express']).default('economy'),
  /** Valor mostrado a quem compra. Se não for mais este, o pedido é recusado em vez de cobrar outro. */
  expectedShippingCents: z.number().int().min(0).optional(),
  // O preço nunca vem do cliente: é lido do banco.
  items: z
    .array(z.object({ variantId: z.number().int().positive(), quantity: z.number().int().min(1).max(10) }))
    .min(1, 'A sacola está vazia.')
    .max(20)
    .refine((items) => new Set(items.map((i) => i.variantId)).size === items.length, 'Há itens repetidos.'),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const uuidParam = z.object({ id: z.uuid('Identificador inválido.') });
export const idempotencyKey = z.uuid('Envie um UUID no cabeçalho Idempotency-Key.');
