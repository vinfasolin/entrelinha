# Entrelinha

Loja virtual de vestuário e acessórios para quem lê até a nota de rodapé. Projeto do desafio técnico Fullstack Pleno: catálogo, sacola, checkout com Pix em ambiente de testes e acompanhamento do pedido. A marca e os produtos são fictícios.

## Tecnologias

| Camada | Escolha | Motivo |
|---|---|---|
| API | Node.js 22, Express 5, TypeScript, Zod | Contratos tipados e validação na borda |
| Banco | PostgreSQL 17, SQL direto com `pg` | Transações, locks e constraints ficam explícitos |
| Web | React 19, Vite | SPA separada, que consome só a própria API |
| Testes | Vitest, Supertest | A API é testada contra um PostgreSQL real |
| Execução | Docker Compose, nginx, GitHub Actions | |

## Como executar

### Tudo com Docker

```bash
cp .env.example .env
docker compose --profile full up -d --build
```

Sobe banco, sandbox de pagamento, API e loja. Loja em http://localhost:8088. As migrações e o catálogo são aplicados quando a API inicia.

### Desenvolvimento

Requer Node.js 22+ e Docker (para o banco).

```bash
cp .env.example .env
npm install
npm run db:up
# um terminal para cada:
npm run dev:sandbox   # http://localhost:4010
npm run dev:api       # http://localhost:3333
npm run dev:web       # http://localhost:5173
```

`npm run db:migrate` aplica as migrações sem iniciar a API.

### Testes

```bash
npm run db:up
npm test
```

Os testes criam um banco temporário e o apagam no fim; os dados de desenvolvimento não são tocados.

## Variáveis de ambiente

| Variável | Uso |
|---|---|
| `POSTGRES_PASSWORD` | Senha do banco no Docker Compose |
| `DATABASE_URL` | Conexão usada pela API fora do Docker |
| `PORT`, `LOG_LEVEL` | Porta e nível de log da API |
| `ORDER_TTL_MINUTES` | Tempo de reserva do estoque |
| `GATEWAY_BASE_URL`, `GATEWAY_TOKEN` | Endereço e token do gateway. O token só é lido pelo backend |
| `GATEWAY_TIMEOUT_MS` | Tempo limite das chamadas ao gateway |
| `SANDBOX_PORT`, `SANDBOX_TOKEN` | Porta e token fictício do sandbox local |
| `DOCKER_GATEWAY_BASE_URL` | Endereço do gateway usado pela API dentro do Docker |
| `ENABLE_PAYMENT_SIMULATION` | Habilita aprovar/recusar o Pix manualmente |

## Pagamento

Integração escrita para o **Juntos Se Faz (staging)**, seguindo a [documentação pública](https://www.juntosefaz.com.br/gateway/docs).

> **Aviso: o gateway usado por padrão é uma simulação local, não oficial** (`apps/sandbox`).
>
> **Por que foi necessária:** em 28/12/2026, a ativação do token de staging exigia um pagamento via Pix de R$ 7,80 e o CPF do candidato. Optei por não fazer o pagamento. Na Pagsmile, a outra opção do desafio, não encontrei cadastro direto para obter credenciais próprias, e a documentação pede para não usar as de exemplo.
>
> **O que não foi testado:** nenhuma chamada autenticada foi feita ao staging oficial.

### Sandbox local

É um serviço HTTP separado, que reproduz a parte de `/payments` descrita na documentação: autenticação por token, formato das respostas, erros 400, 401, 413 e 422 e ausência de estado. A API usa o mesmo adaptador (`juntosefaz-gateway.ts`) que usaria com o staging oficial.

Ele também provoca falhas, por uma rota que não existe no gateway oficial:

```bash
curl -X PUT http://localhost:4010/_sandbox/scenario \
  -H 'Content-Type: application/json' -d '{"scenario": "unavailable"}'
```

| Cenário | Efeito no gateway | Resposta da API da loja |
|---|---|---|
| `normal` | Funciona | 201 |
| `slow` | Demora mais que o tempo limite | 504 |
| `unavailable` | HTTP 500 | 502 |
| `rate_limited` | HTTP 429 | 502 |
| `invalid_response` | HTML no lugar de JSON | 502 |

Em todas as falhas o pedido continua aberto, nada é aprovado e o cliente pode tentar de novo.

### Trocar para o staging oficial

No `.env`, sem alterar código:

```
GATEWAY_BASE_URL=https://www.juntosefaz.com.br/gateway/api/v1
GATEWAY_TOKEN=<seu token>
```

No Docker, defina o mesmo endereço em `DOCKER_GATEWAY_BASE_URL`.

### Fluxo

```
sacola → POST /orders            reserva o estoque       pedido: awaiting_payment
       → POST /orders/:id/payments  gateway: POST /payments  pagamento: creating → pending
       → decisão do banco        gateway: /approve | /decline
            approved             pagamento: approved     pedido: paid
            declined             pagamento: declined     pedido continua aberto para nova tentativa
       → cancelamento            gateway: /cancel        estoque devolvido
       → prazo esgotado          pedido: expired         estoque devolvido
```

### O staging não guarda estado

Segundo a documentação, o staging não persiste pagamentos, `GET /payments/:id` responde `pending` para qualquer id e não há validação de transições. Consequências no projeto:

- **O banco da aplicação é a fonte da verdade.** Consultar o gateway poderia "desfazer" um pagamento aprovado.
- **Não há webhook**, porque a documentação não descreve envio de notificações nem assinatura. A decisão do banco é simulada por `POST /orders/:id/simulate`, que chama o gateway pelo backend. A rota responde 404 se `ENABLE_PAYMENT_SIMULATION` não for `true`.
- **As transições são validadas aqui**, em `payment-state.ts`.

## Decisões de arquitetura

```
apps/api/src
  config/            variáveis de ambiente validadas na inicialização
  db/                pool, transações e migrações
  http/              erros e OpenAPI
  modules/catalog    produtos
  modules/orders     pedidos e reserva de estoque
  modules/payments   estados, serviço e adaptadores de gateway
apps/sandbox/src     simulação local do gateway
apps/web/src         páginas, sacola e cliente da API
```

- **Sandbox como serviço, e não como classe dentro da API**: rede, autenticação, timeout e respostas inválidas são exercitados de verdade.
- **Gateway atrás de uma interface** (`PaymentGateway`): trocar de provedor não afeta as regras do pedido.
- **Idempotência**: `POST /orders` exige `Idempotency-Key`. Repetir o envio devolve o mesmo pedido; a mesma chave com outros dados responde 409.
- **Uma cobrança ativa por pedido**, garantida por índice único parcial, mesmo com cliques simultâneos.
- **Estoque reservado com lock de linha** e `CHECK (stock >= 0)` como última barreira.
- **A chamada ao gateway fica fora da transação**, para não segurar locks enquanto a rede responde.
- **Preço e total vêm do banco**, em centavos inteiros. O cliente envia só variante e quantidade.
- **Na dúvida, não aprova**: timeout, resposta inesperada ou pedido vencido nunca resultam em `paid`.

### Limitações conhecidas

- Não há login. Quem tem o link do pedido (UUID aleatório) pode consultá-lo e cancelá-lo; por isso o e-mail sai mascarado e o endereço não é devolvido.
- Se a API cair durante a criação do Pix, a cobrança pode existir no gateway sem registro do id. A tentativa é marcada como falha após 1 minuto e pode ser refeita.

## API

Especificação OpenAPI 3.1 em `GET /api/v1/openapi.json`.

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/v1/products?category=` | Lista produtos |
| GET | `/api/v1/products/:slug` | Detalha um produto |
| POST | `/api/v1/orders` | Cria o pedido |
| GET | `/api/v1/orders/:id` | Consulta pedido e pagamento |
| POST | `/api/v1/orders/:id/payments` | Gera o Pix |
| POST | `/api/v1/orders/:id/cancel` | Cancela o pedido |
| POST | `/api/v1/orders/:id/simulate` | Só em testes: `{"action":"approve"}` ou `"decline"` |

```bash
curl -X POST http://localhost:3333/api/v1/orders \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: 3f0c8a52-6a0e-4c0e-9d57-0d3a4c1b7e11' \
  -d '{
    "customer": {"name": "Clarice Teste", "email": "clarice@example.com", "phone": "11912345678"},
    "shipping": {"zip": "01310100", "street": "Av. Paulista", "number": "1000", "city": "São Paulo", "state": "SP"},
    "items": [{"variantId": 1, "quantity": 1}]
  }'
```

```json
{
  "data": {
    "id": "8d1cda2e-f049-42ca-8838-9ae2ab2a3b43",
    "status": "awaiting_payment",
    "totalCents": 8990,
    "expiresAt": "2026-12-28T20:54:00.000Z",
    "createdAt": "2026-12-28T20:39:00.000Z",
    "customerEmail": "c•••@example.com",
    "items": [{"productName": "Camiseta Nota de Rodapé", "size": "P", "unitPriceCents": 8990, "quantity": 1}],
    "payment": null
  }
}
```

Erros seguem o formato `{"error": {"code": "out_of_stock", "message": "..."}}`. Em erros de validação (422), `fields` lista cada campo.

## Uso de inteligência artificial

- **Ferramenta:** Claude Code (Anthropic).
- **Onde foi usada:** leitura do enunciado e da documentação do gateway, arquitetura, código da API e do frontend, ilustrações, testes e esta documentação. A versão inicial foi gerada com a ferramenta, a partir da direção de produto definida por mim (loja de vestuário e acessórios).
- **Validação feita com a ferramenta:** testes automatizados contra PostgreSQL real e contra o sandbox por HTTP, e fluxo de compra percorrido no navegador, em desktop e celular.
- **Minha revisão:** _A PREENCHER antes da entrega: o que revisei, alterei e testei._
