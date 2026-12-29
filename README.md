# Entrelinha

Loja virtual de vestuário e acessórios para quem lê até a nota de rodapé. Projeto do desafio técnico Fullstack Pleno: catálogo, sacola, checkout com Pix em ambiente de testes, acompanhamento do pedido, contas com histórico e área administrativa. A marca e os produtos são fictícios.

Há **duas implementações da mesma API**, em Node.js e em Rust, com o mesmo banco, o mesmo contrato e o mesmo frontend. A de Node é a principal, por ser a stack da vaga. A de Rust existe para [comparar o desempenho](benchmark/README.md).

## Tecnologias

| Camada | Escolha | Motivo |
|---|---|---|
| API | Node.js 22, Express 5, TypeScript, Zod | Contratos tipados e validação na borda |
| API alternativa | Rust, axum, sqlx | Comparação de desempenho |
| Banco | PostgreSQL 17, SQL direto com `pg` | Transações, locks e constraints ficam explícitos |
| Web | React 19, Vite | SPA separada, que consome só a própria API |
| Testes | Vitest, Supertest, Testing Library, Playwright, axe | Da regra de negócio à tela, contra um PostgreSQL real |
| Execução | Docker Compose, nginx, GitHub Actions | |

## Como executar

### Tudo com Docker

```bash
cp .env.example .env
docker compose --profile full up -d --build
```

Sobe banco, sandbox de pagamento, API e loja. Loja em http://localhost:8088. As migrações e o catálogo são aplicados quando a API inicia.

Para usar a API em Rust no lugar da de Node, sem mudar mais nada:

```bash
docker compose -f docker-compose.yml -f docker-compose.rust.yml --profile full up -d --build
```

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

### Conta de administrador

Crie uma conta pela loja e promova-a:

```bash
npm run user:admin -- email@exemplo.com
```

Com a loja no Docker, o comando também funciona, porque usa o banco publicado em `localhost:5433`.

### Testes

```bash
npm run db:up
npm test                          # API em Node e frontend
sh apps/api-rust/cargo.sh test    # API em Rust, sem precisar instalar Rust
```

Os testes da API criam um banco temporário e o apagam no fim; os dados de desenvolvimento não são tocados.

Os testes de ponta a ponta usam a loja completa rodando no Docker, com qualquer uma das duas APIs, e criam contas e pedidos nela:

```bash
npx playwright install chromium webkit
LOGINS_PER_MINUTE=1000 WRITES_PER_MINUTE=10000 docker compose --profile full up -d --build --wait
npm run test:e2e
```

Eles percorrem compra, recusa, cancelamento, gateway fora do ar, webhook, contas e administração em desktop, Android e iPhone emulados. Também conferem acessibilidade (axe, WCAG 2.2 AA), rolagem horizontal e tamanho dos alvos de toque em cinco larguras, de 320 a 1440 px.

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
| `WEBHOOK_SECRET` | Segredo que assina os webhooks. Vazio desliga a rota |
| `COOKIE_SECURE` | `true` quando a loja estiver em HTTPS |
| `LOGINS_PER_MINUTE`, `WRITES_PER_MINUTE` | Limites por IP |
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
- **A documentação não descreve webhooks.** O formato usado aqui é uma proposta própria, enviada só pelo sandbox local (veja abaixo). A decisão do banco é simulada por `POST /orders/:id/simulate`, que chama o gateway pelo backend. A rota responde 404 se `ENABLE_PAYMENT_SIMULATION` não for `true`.
- **As transições são validadas aqui**, em `payment-state.ts`.

### Webhooks

`POST /api/v1/webhooks/payments` recebe avisos de mudança de estado. O cabeçalho `X-Webhook-Signature: t=<segundos>,v1=<hex>` traz o HMAC-SHA256 de `<t>.<corpo bruto>`. Assinatura inválida ou com mais de 5 minutos responde 401.

Cada evento é gravado uma única vez. Eventos repetidos, atrasados ou que contrariem a máquina de estados respondem 200 e não mudam nada. Id e valor precisam coincidir com o pagamento registrado.

Para enviar um aviso pelo sandbox, em desenvolvimento:

```bash
curl -X POST http://localhost:4010/_sandbox/webhooks -H 'Content-Type: application/json' \
  -d '{"id": "<id no gateway>", "reference": "<id do pagamento>", "amount": 89.90, "status": "approved"}'
```

## Decisões de arquitetura

```
apps/api           API em Node.js
apps/api-rust      a mesma API em Rust
apps/sandbox       simulação local do gateway
apps/web           loja
contract/          OpenAPI, servido pelas duas APIs
database/          migrações, aplicadas pelas duas APIs
e2e/               testes no navegador
benchmark/         comparação de desempenho e de respostas
```

- **Sandbox como serviço, e não como classe dentro da API**: rede, autenticação, timeout e respostas inválidas são exercitados de verdade.
- **Gateway atrás de uma interface** (`PaymentGateway`): trocar de provedor não afeta as regras do pedido.
- **Idempotência**: `POST /orders` exige `Idempotency-Key`. Repetir o envio devolve o mesmo pedido; a mesma chave com outros dados responde 409.
- **Uma cobrança ativa por pedido**, garantida por índice único parcial, mesmo com cliques simultâneos.
- **Estoque reservado com lock de linha** e `CHECK (stock >= 0)` como última barreira.
- **A chamada ao gateway fica fora da transação**, para não segurar locks enquanto a rede responde.
- **Preço e total vêm do banco**, em centavos inteiros. O cliente envia só variante e quantidade.
- **Na dúvida, não aprova**: timeout, resposta inesperada ou pedido vencido nunca resultam em `paid`.

- **Senhas com scrypt** e sessão em cookie `HttpOnly`, `SameSite=Lax`. O banco guarda só o hash do token.
- **Pedido de outra conta responde 404**, e não 403, para não confirmar que ele existe.
- **Cada resposta traz `X-Request-Id`**, o mesmo id dos logs estruturados.

### Limitações conhecidas

- Pedidos feitos sem conta são abertos a quem tem o link (UUID aleatório); por isso o e-mail sai mascarado e o endereço não é devolvido.
- Não há confirmação de e-mail nem recuperação de senha.
- Os limites por IP ficam na memória de cada processo.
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
| GET | `/api/v1/orders/:id/payments` | Transações do pedido, com a trilha de estados |
| GET | `/api/v1/orders?status=&page=&pageSize=` | Histórico da conta |
| GET | `/api/v1/admin/orders` | Todos os pedidos, só para administradores |
| POST | `/api/v1/auth/register`, `/login`, `/logout` | Conta e sessão |
| GET | `/api/v1/auth/me` | Conta atual |
| POST | `/api/v1/webhooks/payments` | Avisos assinados do gateway |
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
- **Onde foi usada:** leitura do enunciado e da documentação do gateway, arquitetura, código das duas APIs e do frontend, design, ilustrações, testes e esta documentação. A versão inicial foi gerada com a ferramenta, a partir da direção de produto definida por mim (loja de vestuário e acessórios).
- **Validação feita com a ferramenta:** testes automatizados contra PostgreSQL real e contra o sandbox por HTTP, comparação automática das respostas das duas APIs e testes de ponta a ponta no navegador, em desktop e celular emulado.
- **Minha revisão:** _A PREENCHER antes da entrega: o que revisei, alterei e testei._
