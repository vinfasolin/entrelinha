# Entrelinha: API em Node.js

A primeira versão da API da loja. Usa o mesmo banco, as mesmas migrações, o mesmo contrato OpenAPI e o mesmo frontend da [versão em Rust](../api-rust/README.md), que é a apresentada no projeto. As regras de negócio, as variáveis de ambiente e as rotas estão no [README principal](../../README.md).

Feita com Node.js 22, Express 5, TypeScript, Zod e `pg`, com SQL direto, sem ORM.

## Como executar

Os comandos são em Bash e rodam na raiz do repositório.

**Com a loja completa, no Docker:**

```bash
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.node.yml --profile full up -d --build
```

**Em desenvolvimento,** com recarga automática. Requer Node.js 22+ e Docker, para o banco:

```bash
cp .env.example .env
npm install
npm run db:up
# um terminal para cada:
npm run dev:sandbox   # http://localhost:4010
npm run dev:api       # http://localhost:3333
npm run dev:web       # http://localhost:5173
```

`npm run db:migrate` aplica as migrações sem iniciar a API, e `npm run user:admin -- email@exemplo.com` promove uma conta a administrador.

## Testes

```bash
npm run db:up
npm test -w @entrelinha/api
```

Os testes unitários ficam em `test/unit` (senha, estados do pagamento, CEP e frete, assinatura do webhook e configuração) e não precisam de banco. Os demais usam um PostgreSQL real: criam um banco temporário e o apagam no fim, sem tocar nos dados de desenvolvimento. Eles cobrem pedidos, pagamentos, concorrência, webhooks, contas e falhas do gateway.

## Organização

```
src/server.ts          inicialização
src/app.ts             rotas, log e cabeçalhos de segurança
src/config, db, http   variáveis de ambiente, conexão e migrações, erros e limites por IP
src/modules/           catálogo, pedidos, pagamentos, webhooks, frete, contas e endereços
src/cli/               promoção de administrador
```

O gateway fica atrás da interface `PaymentGateway` (`modules/payments/gateway.ts`), e as transições de pagamento, em `payment-state.ts`.
