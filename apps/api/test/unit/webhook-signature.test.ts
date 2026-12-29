import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifySignature } from '../../src/modules/webhooks/webhook-routes.js';

const SECRET = 'segredo_de_teste_0123456789';
const NOW = 1_800_000_000;
const body = Buffer.from('{"id":"evt_1"}');
const sign = (time = NOW, secret = SECRET, raw = body) =>
  `t=${time},v1=${createHmac('sha256', secret).update(`${time}.`).update(raw).digest('hex')}`;

describe('assinatura do webhook', () => {
  it('aceita a assinatura correta dentro de 5 minutos', () => {
    for (const time of [NOW, NOW - 300, NOW + 300]) expect(verifySignature(body, sign(time), SECRET, NOW)).toBe(true);
  });

  it.each([
    ['antiga', sign(NOW - 301)],
    ['do futuro', sign(NOW + 301)],
    ['de outro segredo', sign(NOW, 'outro_segredo_qualquer')],
    ['de outro corpo', sign(NOW, SECRET, Buffer.from('{"id":"evt_2"}'))],
    ['com horário trocado', sign().replace(`t=${NOW}`, `t=${NOW - 1}`)],
    ['malformada', 'v1=abc'],
    ['ausente', undefined],
  ])('recusa assinatura %s', (_, header) => expect(verifySignature(body, header, SECRET, NOW)).toBe(false));
});
