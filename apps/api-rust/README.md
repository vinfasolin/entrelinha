# Entrelinha: API em Rust

A API apresentada no projeto. Cuida de catálogo, frete, pedidos, pagamentos, contas e webhooks. As regras de negócio, as variáveis de ambiente e as rotas estão no [README principal](../../README.md). A mesma API existe em [Node.js](../api/README.md), com o mesmo banco, o mesmo contrato e o mesmo frontend.

**Desempenho:** de 2,0 a 6,0 vezes mais requisições por segundo que a versão em Node.js, e no máximo 12 MB de memória, contra 58 a 236 MB. Para quem compra, a diferença é pequena, porque o tempo é dominado pelo gateway. Os números e os limites da medição estão no [comparativo](../../benchmark/README.md).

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
docker compose --profile full up -d --build
```

Loja em http://localhost:8088 e documentação da API em http://localhost:8088/api/v1/docs. A primeira compilação leva alguns minutos. Depois de alterar o código, recompile só a API:

```bash
docker compose --profile full up -d --build api
docker compose logs -f api
```

As [variáveis de ambiente](../../README.md#variáveis-de-ambiente) são as mesmas nas duas versões. `RESOURCES_DIR` indica a pasta com `database`, `contract` e `swagger-ui`, e já vem certa na imagem Docker.

## Testes

```bash
sh apps/api-rust/cargo.sh test    # roda o cargo no Docker, sem instalar Rust
```

| Camada | O que cobre |
|---|---|
| Testes unitários | Senha, sessão, limites por IP, estados do pagamento, assinatura do webhook, envio, CEP e frete, inclusive com a transportadora ou a busca de CEP fora do ar |
| [`benchmark/parity.mjs`](../../benchmark/parity.mjs) | Envia a mesma sequência às duas APIs e exige respostas iguais: 221, entre status, corpo, cabeçalhos e cookies |
| [Playwright](../../README.md#ui-e-ux-com-playwright) | A loja inteira no navegador, em desktop, Android e iPhone emulados, com esta API |

O CI roda as três a cada push. Para comparar as respostas na sua máquina, siga o [passo a passo](../../benchmark/README.md#como-repetir).

**Testado no staging oficial do Juntos Se Faz em 29 e 30/12/2026,** pela API e pelo navegador: criação do pagamento, aprovação, recusa com nova tentativa e cancelamento. O frete foi cotado no ambiente de testes do Melhor Envio.

## Organização

```
src/main.rs          inicialização e encerramento
src/routes.rs        rotas: leem a requisição, conferem a sessão e chamam os módulos
src/http.rs          limite por IP, log e cabeçalhos de segurança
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

As regras de negócio e as [decisões de arquitetura](../../README.md#decisões-de-arquitetura) são as mesmas nas duas versões: estoque reservado com lock, idempotência, uma cobrança ativa por pedido, chamada ao gateway fora da transação e, na dúvida, nada é aprovado.

## Diferenças em relação à versão em Node

- Não envia os cabeçalhos `RateLimit` nem `ETag`. Os limites por IP são os mesmos.
- Não tem testes de integração próprios com o banco. Essa parte é coberta pela comparação de respostas, que roda as duas APIs com banco e sandbox, e pelos testes de navegador.
- `npm run user:admin`, que promove um administrador, existe só no projeto Node e vale para as duas. Sem Node, há um [comando SQL](../../README.md#conta-de-administrador).
