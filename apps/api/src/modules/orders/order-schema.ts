import { z } from 'zod';
import { digits, emailField, nameField } from '../../http/fields.js';
import { addressSchema } from '../addresses/address-schema.js';

export const createOrderSchema = z.object({
  customer: z.object({
    name: nameField,
    email: emailField,
    phone: digits(/^\d{10,11}$/, 'Informe o telefone com DDD.'),
  }),
  shipping: addressSchema,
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

export const idempotencyKey = z.uuid('Envie um UUID no cabeçalho Idempotency-Key.');
