import type { Order } from './api';
import { METHODS } from './PaymentMethods';

export interface OrderDescription {
  tone: 'waiting' | 'success' | 'error' | 'closed';
  title: string;
  text: string;
  canPay: boolean;
}

export function describeOrder({ status, payment, fulfillment, expiresAt }: Order): OrderDescription {
  if (fulfillment?.status === 'delivered')
    return { tone: 'success', title: 'Pedido entregue', text: 'Boa leitura, e bom uso.', canPay: false };
  if (fulfillment?.status === 'shipped')
    return { tone: 'success', title: 'Pedido a caminho', text: 'Suas peças saíram para entrega.', canPay: false };
  if (status === 'paid')
    return { tone: 'success', title: 'Pagamento aprovado', text: 'Pedido confirmado. Já vamos separar suas peças.', canPay: false };
  if (status === 'cancelled')
    return { tone: 'closed', title: 'Pedido cancelado', text: 'Nada foi cobrado e as peças voltaram ao estoque.', canPay: false };
  if (status === 'expired')
    return { tone: 'closed', title: 'O prazo do pagamento acabou', text: 'As peças voltaram ao estoque. Para comprar, faça um novo pedido.', canPay: false };
  switch (payment?.status) {
    case 'pending':
      return {
        tone: 'waiting', title: METHODS[payment.method].waiting, canPay: false,
        text: payment.method === 'pix'
          ? 'Copie o código e pague no app do seu banco. Esta página se atualiza sozinha.'
          : 'Pagamento simulado: não há nada para pagar nem dados para informar. Esta página se atualiza sozinha.',
      };
    case 'creating':
      return { tone: 'waiting', title: 'Gerando o pagamento', text: 'Isso leva poucos segundos.', canPay: false };
    case 'declined':
      return { tone: 'error', title: 'Pagamento recusado', text: `Nada foi cobrado. O pedido continua aberto até ${new Date(expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}: escolha como pagar e tente de novo.`, canPay: true };
    case 'failed':
      return { tone: 'error', title: 'Não conseguimos gerar o pagamento', text: 'O serviço de pagamento falhou. Suas peças continuam reservadas.', canPay: true };
    default:
      return { tone: 'waiting', title: 'Pedido reservado', text: 'Falta escolher o pagamento para concluir a compra.', canPay: true };
  }
}
