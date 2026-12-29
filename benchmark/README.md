# Node.js × Rust: a mesma API, medida

> **Os números abaixo são de 28/12/2026**, antes de as duas APIs ganharem busca, fotos, frete e envio. As respostas foram comparadas de novo na versão atual; o desempenho ainda não foi medido de novo.

**Conclusão:** a API em Rust atendeu de 2,1 a 5,6 vezes mais requisições por segundo e usou bem menos memória. Para quem compra, a diferença quase desaparece: pedido e Pix levaram 256 ms em Node e 242 ms em Rust, porque o tempo é dominado pelo gateway de pagamento.

Para uma loja deste porte, Node atende com folga e é a stack da vaga. Rust passa a compensar quando o volume, ou o custo de memória por instância, é o problema.

## Requisições por segundo

Mediana de 3 rodadas de 10 s, com 64 conexões simultâneas. Nenhuma resposta de erro HTTP; duas das 48 medições tiveram um timeout de conexão cada.

### Uma CPU para a API

| Operação | Node (req/s) | Rust (req/s) | Diferença | p99 Node | p99 Rust |
|---|--:|--:|--:|--:|--:|
| Sem banco (`GET /config`) | 2.195 | 12.214 | 5,6× | 74 ms | 9 ms |
| Catálogo (`GET /products`) | 960 | 2.557 | 2,7× | 151 ms | 47 ms |
| Consulta de pedido (`GET /orders/:id`) | 998 | 3.289 | 3,3× | 138 ms | 33 ms |
| Criação de pedido (`POST /orders`) | 306 | 856 | 2,8× | 378 ms | 137 ms |

### Quatro CPUs para a API

| Operação | Node (req/s) | Rust (req/s) | Diferença | p99 Node | p99 Rust |
|---|--:|--:|--:|--:|--:|
| Sem banco (`GET /config`) | 4.105 | 9.858 | 2,4× | 61 ms | 13 ms |
| Catálogo (`GET /products`) | 1.727 | 4.348 | 2,5× | 91 ms | 29 ms |
| Consulta de pedido (`GET /orders/:id`) | 1.887 | 5.961 | 3,2× | 80 ms | 22 ms |
| Criação de pedido (`POST /orders`) | 514 | 1.079 | 2,1× | 256 ms | 106 ms |

Com quatro CPUs, a API em Rust não chegou a usar todas. O limite passou a ser o resto do ambiente: o gerador de carga, na rota sem banco, e o PostgreSQL, nas demais. Os números dela nessa tabela são, portanto, um piso.

## Memória

| | Em repouso | Pico |
|---|--:|--:|
| Node, 1 processo | 27 MB | 57 MB |
| Rust, 1 CPU | 4 MB | 8 MB |
| Node, 4 processos | 118 MB | 245 MB |
| Rust, 4 CPUs | 4 MB | 9 MB |

## Compra completa

Criar o pedido e gerar o Pix, uma compra por vez, com o gateway simulado demorando 200 ms: **256,1 ms em Node e 242,5 ms em Rust** (mediana de 50 compras).

## O que é igual e o que não é

As duas APIs usam o mesmo banco, o mesmo SQL nas operações principais, o mesmo total de conexões e o mesmo contrato. `parity.mjs` compara 154 respostas (status, corpo, cabeçalhos e cookies) e todas coincidem.

O teste compara duas implementações completas, e não só as linguagens. Estas diferenças pesam no resultado:

- O `sqlx` reaproveita consultas preparadas; o `pg`, como usado aqui, não.
- O Express calcula um `ETag` para cada resposta.
- Com quatro CPUs, Node roda como quatro processos (`cluster`), e Rust como um só.

Outros limites da medição:

- Tudo rodou em um notebook (Intel Core i5-10210U, 8 CPUs lógicas, Docker no Windows), com CPUs fixas por serviço. CPUs lógicas vizinhas dividem o mesmo núcleo físico.
- Não há rede real entre cliente, API e banco. Os valores servem para comparar as duas versões, e não para prever a capacidade em produção.
- O estoque foi ampliado e o limite por IP desligado, para medir a criação de pedidos.

## Como repetir

Precisa de Docker e Node.js 22. Leva cerca de 25 minutos; feche outros programas antes.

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
