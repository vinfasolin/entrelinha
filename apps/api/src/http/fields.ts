import { z } from 'zod';

export const nameField = z
  .string({ error: 'Informe seu nome.' })
  .trim()
  .min(3, 'Informe seu nome completo.')
  .max(120, 'Use até 120 caracteres.');

export const emailField = z
  .string({ error: 'Informe seu e-mail.' })
  .trim()
  .toLowerCase()
  .pipe(z.email('E-mail inválido.'));
