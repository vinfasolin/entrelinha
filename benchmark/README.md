# Node.js × Rust: a mesma API, medida

Medido em 29/12/2026, com busca, fotos, frete e envio nas duas APIs. A conta obrigatória e os endereços salvos vieram depois e não estão nos números: cada compra passou a ler a sessão e a gravar o telefone, nas duas versões.

**Conclusão:** a API em Rust atendeu de 1,8 a 5,8 vezes mais requisições por segundo e usou bem menos memória. Para quem compra, a diferença quase desaparece: pedido e Pix levaram 251 ms em Node e 229 ms em Rust, porque o tempo é dominado pelo gateway de pagamento.

Para uma loja deste porte, Node atende com folga e é a stack da vaga. Rust passa a compensar quando o volume, ou o custo de memória por instância, é o problema.

## Requisições por segundo

Mediana de 3 rodadas de 10 s, com 64 conexões simultâneas. Nenhuma resposta de erro HTTP; duas das 48 medições, ambas da API em Rust, tiveram um timeout de conexão cada.

### Uma CPU para a API

| Operação | Node (req/s) | Rust (req/s) | Diferença | p99 Node | p99 Rust |
|---|--:|--:|--:|--:|--:|
| Sem banco (`GET /config`) | 1.853 | 10.782 | 5,8× | 93 ms | 13 ms |
| Catálogo (`GET /products`) | 740 | 1.812 | 2,4× | 201 ms | 70 ms |
| Consulta de pedido (`GET /orders/:id`) | 831 | 2.677 | 3,2× | 171 ms | 53 ms |
| Criação de pedido (`POST /orders`) | 239 | 548 | 2,3× | 442 ms | 208 ms |

### Quatro CPUs para a API

| Operação | Node (req/s) | Rust (req/s) | Diferença | p99 Node | p99 Rust |
|---|--:|--:|--:|--:|--:|
| Sem banco (`GET /config`) | 3.205 | 9.404 | 2,9× | 73 ms | 14 ms |
| Catálogo (`GET /products`) | 1.311 | 2.356 | 1,8× | 134 ms | 62 ms |
| Consulta de pedido (`GET /orders/:id`) | 1.527 | 4.579 | 3,0× | 107 ms | 38 ms |
| Criação de pedido (`POST /orders`) | 337 | 730 | 2,2× | 406 ms | 162 ms |

Com quatro CPUs, a API em Rust não chegou a usar todas. O limite passou a ser o resto do ambiente: o gerador de carga, na rota sem banco, e o PostgreSQL, nas demais. Os números dela nessa tabela são, portanto, um piso.

## Memória

| | Em repouso | Pico |
|---|--:|--:|
| Node, 1 processo | 27 MB | 58 MB |
| Rust, 1 CPU | 7 MB | 10 MB |
| Node, 4 processos | 116 MB | 245 MB |
| Rust, 4 CPUs | 7 MB | 11 MB |

## Compra completa

Criar o pedido e gerar o Pix, uma compra por vez, com o gateway simulado demorando 200 ms: **251,1 ms em Node e 229,3 ms em Rust** (mediana de 50 compras).

## O que é igual e o que não é

As duas APIs usam o mesmo banco, o mesmo SQL nas operações principais, o mesmo total de conexões e o mesmo contrato. `parity.mjs` compara 192 respostas (status, corpo, cabeçalhos e cookies) e todas coincidem.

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
