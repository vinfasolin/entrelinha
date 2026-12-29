const digits = (value: string, max: number) => value.replace(/\D/g, '').slice(0, max);

export function formatPhone(value: string): string {
  // Aceita o número colado com o código do Brasil.
  const d = digits(value.replace(/^\s*\+\s*55/, ''), 11);
  if (d.length < 3) return d;
  const split = d.length > 10 ? 7 : 6;
  return `(${d.slice(0, 2)}) ${d.slice(2, split)}${d.length > split ? `-${d.slice(split)}` : ''}`;
}

export function formatZip(value: string): string {
  const d = digits(value, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}
