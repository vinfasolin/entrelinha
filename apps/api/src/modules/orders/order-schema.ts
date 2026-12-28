import { z } from 'zod';

const text = (max: number, message: string) => z.string({ error: message }).trim().min(1, message).max(max);
const digits = (pattern: RegExp, message: string) =>
  z
    .string({ error: message })
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => pattern.test(v), message);

export const createOrderSchema = z.object({
  customer: z.object({
    name: z.string({ error: 'Informe seu nome.' }).trim().min(3, 'Informe seu nome completo.').max(120),
    email: z.string({ error: 'Informe seu e-mail.' }).trim().toLowerCase().pipe(z.email('E-mail inválido.')),
    phone: digits(/^\d{10,11}$/, 'Informe o telefone com DDD.'),
  }),
  shipping: z.object({
    zip: digits(/^\d{8}$/, 'O CEP tem 8 dígitos.'),
    street: text(160, 'Informe a rua.'),
    number: text(20, 'Informe o número.'),
    complement: z.string().trim().max(80).default(''),
    city: text(80, 'Informe a cidade.'),
    state: z
      .string({ error: 'Informe a UF.' })
      .trim()
      .toUpperCase()
      .regex(/^(A[CLPM]|BA|CE|DF|ES|GO|M[AGST]|P[ABEIR]|R[JNORS]|S[CEP]|TO)$/, 'UF inválida.'),
  }),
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
