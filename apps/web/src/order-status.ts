import type { Order } from './api';

export interface OrderDescription {
  tone: 'waiting' | 'success' | 'error' | 'closed';
  title: string;
  text: string;
  canPay: boolean;
}

export function describeOrder({ status, payment, fulfillment }: Order): OrderDescription {
  if (fulfillment?.status === 'delivered')
    return { tone: 'success', title: 'Pedido entregue', text: 'Boa leitura, e bom uso.', canPay: false };
  if (fulfillment?.status === 'shipped')
    return { tone: 'success', title: 'Pedido a caminho', text: 'Suas peças saíram para entrega.', canPay: false };
  if (status === 'paid')
    return { tone: 'success', title: 'Pagamento aprovado', text: 'Pedido confirmado. Já vamos separar suas peças.', canPay: false };
  if (status === 'cancelled')
    return { tone: 'closed', title: 'Pedido cancelado', text: 'Nada foi cobrado e as peças voltaram ao estoque.', canPay: false };
  if (status === 'expired')
    return { tone: 'closed', title: 'O prazo do Pix acabou', text: 'As peças voltaram ao estoque. Para comprar, faça um novo pedido.', canPay: false };
  switch (payment?.status) {
    case 'pending':
      return { tone: 'waiting', title: 'Aguardando o Pix', text: 'Copie o código e pague no app do seu banco. Esta página se atualiza sozinha.', canPay: false };
    case 'creating':
      return { tone: 'waiting', title: 'Gerando o Pix', text: 'Isso leva poucos segundos.', canPay: false };
    case 'declined':
      return { tone: 'error', title: 'Pagamento recusado', text: 'Nada foi cobrado. Suas peças continuam reservadas: gere um novo Pix para tentar de novo.', canPay: true };
    case 'failed':
      return { tone: 'error', title: 'Não conseguimos gerar o Pix', text: 'O serviço de pagamento falhou. Suas peças continuam reservadas.', canPay: true };
    default:
      return { tone: 'waiting', title: 'Pedido reservado', text: 'Falta gerar o Pix para concluir a compra.', canPay: true };
  }
}
