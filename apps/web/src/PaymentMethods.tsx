import type { PaymentMethod } from './api';

/** Só o Pix tem retorno próprio no gateway de testes. Nos demais, a loja não pede nenhum dado bancário. */
export const METHODS: Record<PaymentMethod, { name: string; hint: string; waiting: string }> = {
  pix: { name: 'Pix', hint: 'O código aparece assim que você confirma.', waiting: 'Aguardando o Pix' },
  credit_card: { name: 'Cartão de crédito', hint: 'Simulado, à vista. Não pedimos os dados do cartão.', waiting: 'Aguardando o cartão' },
  debit_card: { name: 'Cartão de débito', hint: 'Simulado. Não pedimos os dados do cartão.', waiting: 'Aguardando o cartão' },
  boleto: { name: 'Boleto', hint: 'Simulado, sem código de barras.', waiting: 'Aguardando o boleto' },
};
/** Para o meio de uma frase: "com cartão de crédito", "com Pix". */
export const inSentence = (method: PaymentMethod) => (method === 'pix' ? 'Pix' : METHODS[method].name.toLowerCase());

export function PaymentMethods({ value, onChange, disabled }: { value: PaymentMethod; onChange: (method: PaymentMethod) => void; disabled?: boolean }) {
  return (
    <fieldset disabled={disabled} className="delivery methods">
      <legend>Pagamento</legend>
      {(Object.keys(METHODS) as PaymentMethod[]).map((id) => (
        <label key={id} className="option">
          <input type="radio" name="pagamento" checked={value === id} onChange={() => onChange(id)} />
          <span>{METHODS[id].name}<small>{METHODS[id].hint}</small></span>
        </label>
      ))}
    </fieldset>
  );
}
