const json = (schema: object) => ({ content: { 'application/json': { schema } } });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const data = (schema: object) => json({ type: 'object', properties: { data: schema } });
const ok = (description: string, schema: object) => ({ description, ...data(schema) });
const fail = (description: string) => ({ description, ...json(ref('Error')) });
const orderId = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
const str = { type: 'string' };
const int = { type: 'integer' };

export const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'Entrelinha API',
    version: '1.0.0',
    description: 'Catálogo, pedidos e pagamentos Pix em ambiente de testes. Valores em centavos.',
  },
  servers: [{ url: '/api/v1' }],
  paths: {
    '/config': { get: { summary: 'Gateway em uso e simulação', responses: { 200: { description: 'Configuração pública' } } } },
    '/products': {
      get: {
        summary: 'Lista produtos',
        parameters: [{ name: 'category', in: 'query', schema: { enum: ['vestuario', 'acessorios'] } }],
        responses: { 200: ok('Produtos', { type: 'array', items: ref('Product') }), 422: fail('Filtro inválido') },
      },
    },
    '/products/{slug}': {
      get: {
        summary: 'Detalha um produto',
        parameters: [{ name: 'slug', in: 'path', required: true, schema: str }],
        responses: { 200: ok('Produto', ref('Product')), 404: fail('Não encontrado') },
      },
    },
    '/orders': {
      post: {
        summary: 'Cria o pedido e reserva o estoque',
        parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: { required: true, ...json(ref('CreateOrder')) },
        responses: {
          201: ok('Pedido criado', ref('Order')),
          200: ok('Repetição com a mesma chave', ref('Order')),
          409: fail('out_of_stock ou idempotency_conflict'),
          422: fail('Dados inválidos'),
          429: fail('Limite de requisições'),
        },
      },
    },
    '/orders/{id}': {
      get: {
        summary: 'Consulta pedido e pagamento',
        parameters: [orderId],
        responses: { 200: ok('Pedido', ref('Order')), 404: fail('Não encontrado') },
      },
    },
    '/orders/{id}/payments': {
      post: {
        summary: 'Gera o Pix ou devolve o que já está ativo',
        parameters: [orderId],
        responses: {
          201: ok('Pix gerado', ref('Order')),
          200: ok('Já havia um Pix ativo', ref('Order')),
          409: fail('Pedido encerrado'),
          502: fail('Gateway indisponível'),
          504: fail('Gateway não respondeu a tempo'),
        },
      },
    },
    '/orders/{id}/cancel': {
      post: {
        summary: 'Cancela o pedido e devolve o estoque',
        parameters: [orderId],
        responses: { 200: ok('Pedido cancelado', ref('Order')), 409: fail('Pedido encerrado') },
      },
    },
    '/orders/{id}/simulate': {
      post: {
        summary: 'Somente testes: aprova ou recusa o Pix no staging',
        description: 'Responde 404 quando ENABLE_PAYMENT_SIMULATION não é true.',
        parameters: [orderId],
        requestBody: {
          required: true,
          ...json({ type: 'object', required: ['action'], properties: { action: { enum: ['approve', 'decline'] } } }),
        },
        responses: { 200: ok('Pedido atualizado', ref('Order')), 409: fail('Sem Pix pendente') },
      },
    },
  },
  components: {
    schemas: {
      Product: {
        type: 'object',
        properties: {
          slug: str, name: str, category: { enum: ['vestuario', 'acessorios'] }, description: str,
          composition: str, care: str, priceCents: int, illustration: str, color: str,
          variants: { type: 'array', items: { type: 'object', properties: { id: int, size: str, stock: int } } },
        },
      },
      CreateOrder: {
        type: 'object',
        required: ['customer', 'shipping', 'items'],
        properties: {
          customer: { type: 'object', required: ['name', 'email', 'phone'], properties: { name: str, email: str, phone: str } },
          shipping: {
            type: 'object',
            required: ['zip', 'street', 'number', 'city', 'state'],
            properties: { zip: str, street: str, number: str, complement: str, city: str, state: str },
          },
          items: {
            type: 'array',
            items: { type: 'object', required: ['variantId', 'quantity'], properties: { variantId: int, quantity: int } },
          },
        },
      },
      Order: {
        type: 'object',
        properties: {
          id: str, status: { enum: ['awaiting_payment', 'paid', 'cancelled', 'expired'] }, totalCents: int,
          expiresAt: str, createdAt: str, customerEmail: { ...str, description: 'Mascarado' },
          items: {
            type: 'array',
            items: { type: 'object', properties: { productName: str, size: str, unitPriceCents: int, quantity: int } },
          },
          payment: {
            type: ['object', 'null'],
            properties: {
              id: str, provider: str, amountCents: int, pixCode: { type: ['string', 'null'] },
              status: { enum: ['creating', 'pending', 'approved', 'declined', 'failed', 'cancelled', 'expired'] },
            },
          },
        },
      },
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: str, message: str,
              fields: { type: 'array', items: { type: 'object', properties: { path: str, message: str } } },
            },
          },
        },
      },
    },
  },
};
