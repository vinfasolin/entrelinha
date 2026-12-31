# Entrelinha: API em Rust

A mesma API da loja, escrita em Rust. Usa o mesmo banco, as mesmas migrações, o mesmo contrato OpenAPI e o mesmo frontend da [versão em Node.js](../../README.md), que é a principal do projeto. Esta existe para comparar o desempenho das duas.

**Resultado:** de 1,8 a 5,8 vezes mais requisições por segundo e bem menos memória. Para quem compra, a diferença quase desaparece, porque o tempo é dominado pelo gateway. Os números e os limites da medição estão em [benchmark](../../benchmark/README.md).

## Tecnologias

| Parte | Escolha |
|---|---|
| HTTP | axum, tokio |
| Banco | sqlx, com SQL direto, sem ORM |
| Chamadas externas | reqwest: gateway, Melhor Envio, ViaCEP e BrasilAPI |
| Senhas e assinaturas | scrypt, hmac, sha2 |
| Logs | tracing, em JSON |

## Como executar

Só precisa de Docker. Rode na raiz do repositório; no Windows, use o Git Bash.

```bash
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.rust.yml --profile full up -d --build
```

Loja em http://localhost:8088 e documentação da API em http://localhost:8088/api/v1/docs. A primeira compilação leva alguns minutos.

Para voltar à API em Node, com os mesmos dados:

```bash
docker compose --profile full up -d --build
```

As variáveis de ambiente são as [da versão em Node](../../README.md#variáveis-de-ambiente). Há duas a mais, opcionais: `DB_POOL` (conexões com o banco, 10 por padrão) e `RESOURCES_DIR` (pasta com `database`, `contract` e `swagger-ui`, já certa na imagem Docker).

A conta de administrador é criada como na versão em Node, porque o banco é o mesmo.

## Testes

```bash
sh apps/api-rust/cargo.sh test    # roda o cargo no Docker, sem instalar Rust
```

| Camada | O que cobre |
|---|---|
| Testes unitários | Senha, sessão, limites por IP, estados do pagamento, assinatura do webhook, envio, CEP e frete, inclusive com a transportadora ou a busca de CEP fora do ar |
| [`benchmark/parity.mjs`](../../benchmark/parity.mjs) | Envia a mesma sequência às duas APIs e exige respostas iguais: 202, entre status, corpo, cabeçalhos e cookies |
| [Playwright](../../README.md#ui-e-ux-com-playwright) | A loja inteira no navegador, em desktop, Android e iPhone emulados, com esta API no lugar da de Node |

O CI roda os testes unitários e os de navegador a cada push. A comparação de respostas é manual, e o passo a passo está em [benchmark](../../benchmark/README.md#como-repetir).

**Testado no staging oficial do Juntos Se Faz em 29/12/2026:** criação do Pix, aprovação, recusa com nova tentativa e cancelamento. O frete foi cotado no ambiente de testes do Melhor Envio.

## Organização

```
src/main.rs          rotas, cabeçalhos de segurança, log e inicialização
src/config.rs        variáveis de ambiente
src/migrate.rs       aplica database/migrations, com a mesma tabela de controle da API em Node
src/error.rs         formato único dos erros
src/validation.rs    validação do pedido, dos endereços e dos campos comuns
src/limit.rs         limite de requisições por IP
src/catalog.rs       produtos, busca e ordenação
src/shipping.rs      endereço pelo CEP e frete
src/orders.rs        criação do pedido, estoque e consulta
src/payments.rs      estados do pagamento, expiração e webhooks
src/gateway.rs       chamadas ao Juntos Se Faz ou ao sandbox local
src/webhook.rs       assinatura e leitura dos avisos
src/fulfillment.rs   envio e entrega
src/history.rs       histórico e transações
src/auth.rs          contas, senhas e sessões
src/addresses.rs     endereços salvos e o padrão de cada conta
src/docs.rs          página da documentação
```

As regras de negócio e as [decisões de arquitetura](../../README.md#decisões-de-arquitetura) são as mesmas da versão em Node: estoque reservado com lock, idempotência, uma cobrança ativa por pedido, chamada ao gateway fora da transação e, na dúvida, nada é aprovado.

## Diferenças em relação à versão em Node

- Não envia os cabeçalhos `RateLimit` nem `ETag`. Os limites por IP são os mesmos.
- Não tem testes de integração próprios com o banco. Essa parte é coberta pela comparação de respostas e pelos testes de navegador.
- O comando que promove um administrador (`npm run user:admin`) existe só no projeto Node, e vale para as duas.
