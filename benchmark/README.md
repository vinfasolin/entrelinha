# Rust × Node.js: a mesma API, medida

Medido em 31/12/2026, com a versão atual das duas APIs, incluindo conta obrigatória, endereços salvos e meios de pagamento.

**Conclusão:** a API em Rust atendeu de 2,0 a 6,0 vezes mais requisições por segundo, respondeu mais rápido sob carga e usou no máximo 12 MB de memória, contra 58 a 236 MB da API em Node.js. Por isso é a versão apresentada no projeto.

**O que isso não quer dizer:** com uma compra por vez, a diferença quase desaparece. Pedido e Pix levaram 232 ms em Rust e 251 ms em Node, porque o tempo é dominado pelo gateway de pagamento. Uma loja pequena seria bem atendida pelas duas. O ganho aparece com muitos acessos ao mesmo tempo e no custo de memória por instância.

O carregamento das páginas é outra medição, e não depende da API escolhida: veja [Velocidade](../README.md#velocidade).

## Requisições por segundo

Mediana de 3 rodadas de 10 s, com 64 conexões simultâneas. Nenhuma das 48 medições teve erro HTTP ou de conexão.

### Uma CPU para a API

| Operação | Rust (req/s) | Node (req/s) | Diferença | p99 Rust | p99 Node |
|---|--:|--:|--:|--:|--:|
| Sem banco (`GET /config`) | 9.271 | 1.541 | 6,0× | 15 ms | 101 ms |
| Catálogo (`GET /products`) | 1.473 | 650 | 2,3× | 97 ms | 221 ms |
| Consulta de pedido (`GET /orders/:id`) | 1.429 | 541 | 2,6× | 91 ms | 221 ms |
| Criação de pedido (`POST /orders`) | 396 | 169 | 2,3× | 372 ms | 630 ms |

### Quatro CPUs para a API

| Operação | Rust (req/s) | Node (req/s) | Diferença | p99 Rust | p99 Node |
|---|--:|--:|--:|--:|--:|
| Sem banco (`GET /config`) | 9.405 | 3.250 | 2,9× | 14 ms | 87 ms |
| Catálogo (`GET /products`) | 2.277 | 1.194 | 1,9× | 59 ms | 149 ms |
| Consulta de pedido (`GET /orders/:id`) | 2.784 | 944 | 2,9× | 58 ms | 165 ms |
| Criação de pedido (`POST /orders`) | 575 | 289 | 2,0× | 227 ms | 443 ms |

Com quatro CPUs, a API em Rust não chegou a usar todas. O limite passou a ser o resto do ambiente: o gerador de carga, na rota sem banco, e o PostgreSQL, nas demais. Os números dela nessa tabela são, portanto, um piso.

## Memória

| | Em repouso | Pico |
|---|--:|--:|
| Rust, 1 CPU | 7 MB | 10 MB |
| Node, 1 processo | 28 MB | 58 MB |
| Rust, 4 CPUs | 7 MB | 12 MB |
| Node, 4 processos | 119 MB | 236 MB |

## Compra completa

Criar o pedido e gerar o Pix, uma compra por vez, com o gateway simulado demorando 200 ms: **232,3 ms em Rust e 250,6 ms em Node** (mediana de 50 compras).

## O que é igual e o que não é

As duas APIs usam o mesmo banco, o mesmo SQL nas operações principais, o mesmo total de conexões e o mesmo contrato. `parity.mjs` compara 221 respostas (status, corpo, cabeçalhos e cookies) e todas coincidem. O CI repete essa comparação a cada push.

O teste compara duas implementações completas, e não só as linguagens. Estas diferenças pesam no resultado:

- O `sqlx` reaproveita consultas preparadas; o `pg`, como usado aqui, não.
- O Express calcula um `ETag` para cada resposta.
- Com quatro CPUs, Node roda como quatro processos (`cluster`), e Rust como um só.

Outros limites da medição:

- Tudo rodou em um notebook (Intel Core i5-10210U, 8 CPUs lógicas, Docker no Windows), com CPUs fixas por serviço. CPUs lógicas vizinhas dividem o mesmo núcleo físico.
- Não há rede real entre cliente, API e banco. Os valores servem para comparar as duas versões, e não para prever a capacidade em produção.
- O frete usa a tabela estimada, sem chamar a transportadora.
- O estoque foi ampliado e o limite por IP desligado, para medir a criação de pedidos.

## Como repetir

Precisa de Docker e Node.js 22. Leva cerca de 30 minutos; feche outros programas antes.

```bash
cd benchmark
node run.mjs 10 3        # segundos por medição e rodadas; grava results.json
```

Para comparar as respostas das duas APIs:

```bash
docker compose up -d --build --wait db sandbox node rust
node parity.mjs http://localhost:3401 http://localhost:3402
docker compose --profile tools down -v
```
