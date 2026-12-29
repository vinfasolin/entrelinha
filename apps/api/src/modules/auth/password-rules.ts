/** A mesma lista aparece na loja (`apps/web/src/password-rules.ts`). A regra que vale é esta. */
const RULES: [label: string, test: (password: string) => boolean][] = [
  ['10 caracteres', (p) => p.length >= 10],
  ['letra maiúscula', (p) => /\p{Lu}/u.test(p)],
  ['letra minúscula', (p) => /\p{Ll}/u.test(p)],
  ['número', (p) => /\d/.test(p)],
  ['caractere especial', (p) => /[^\p{L}\p{M}\p{N}\s]/u.test(p)],
];

export const missingRules = (password: string) => RULES.filter(([, test]) => !test(password)).map(([label]) => label);
