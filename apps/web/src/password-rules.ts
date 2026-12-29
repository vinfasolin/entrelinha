/** Orienta enquanto a pessoa digita. Quem recusa a senha é a API (`password-rules.ts`). */
export const PASSWORD_RULES: [label: string, test: (password: string) => boolean][] = [
  ['Pelo menos 10 caracteres', (p) => p.length >= 10],
  ['Uma letra maiúscula', (p) => /\p{Lu}/u.test(p)],
  ['Uma letra minúscula', (p) => /\p{Ll}/u.test(p)],
  ['Um número', (p) => /\d/.test(p)],
  ['Um caractere especial, como ! @ # ?', (p) => /[^\p{L}\p{M}\p{N}\s]/u.test(p)],
];
