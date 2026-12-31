# Entrelinha

Loja virtual de vestuário e acessórios para quem lê até a nota de rodapé. Projeto do desafio técnico Fullstack Pleno: catálogo com busca, sacola com endereço e frete pelo CEP, checkout em ambiente de testes com Pix e, simulados, cartão e boleto, acompanhamento do pagamento à entrega, contas com histórico, endereços salvos e dados editáveis e área administrativa. O objetivo é mostrar um fluxo de compra completo, em que o estado do pedido continua correto mesmo quando o gateway falha. A marca e os produtos são fictícios.

**A API é escrita em Rust.** O repositório traz também a mesma API em [Node.js](apps/api/README.md), com o mesmo banco, o mesmo contrato e o mesmo frontend. A de Node veio primeiro, e a de Rust foi escrita para comparar as duas: atendeu de 2,0 a 6,0 vezes mais requisições por segundo e usou no máximo 12 MB de memória, contra 58 a 236 MB. Por isso ela é a versão apresentada. Os números, e o que eles não dizem, estão no [comparativo](benchmark/README.md).

## Projeto publicado

| | Rust (apresentada) | Node.js |
|---|---|---|
| Loja | https://loja-rust.guichatbot.com.br | https://loja-node.guichatbot.com.br |
| API | https://loja-rust.guichatbot.com.br/api/v1/products | https://loja-node.guichatbot.com.br/api/v1/products |
| Documentação da API | https://loja-rust.guichatbot.com.br/api/v1/docs/ | https://loja-node.guichatbot.com.br/api/v1/docs/ |

É um ambiente de testes: nada é cobrado, e botões na tela do pedido aprovam ou recusam o pagamento. Use dados fictícios.

## Tecnologias

| Camada | Escolha | Motivo |
|---|---|---|
| API | Rust, axum, tokio | Desempenho, pouca memória e erros pegos na compilação |
| API alternativa | Node.js 22, Express 5, TypeScript, Zod | Primeira versão, mantida como referência e para a comparação |
| Banco | PostgreSQL 17, SQL direto com `sqlx` | Transações, locks e constraints ficam explícitos |
| Web | React 19, Vite | SPA separada, que consome só a própria API |
| Testes | cargo test, Playwright, axe, Vitest, Testing Library, Supertest | Da regra de negócio à tela, contra um PostgreSQL real |
| Execução | Docker Compose, nginx, GitHub Actions | |

## Como executar

Os comandos estão em Bash. No Windows, use o Git Bash.

### Tudo com Docker

Só precisa de Docker, sem instalar Rust nem Node.js:

```bash
cp .env.example .env
docker compose --profile full up -d --build
```

Sobe banco, sandbox de pagamento, API em Rust e loja. Abra http://localhost:8088. A primeira compilação do Rust leva alguns minutos.

Para usar a API em Node.js no lugar, com os mesmos dados:

```bash
docker compose -f docker-compose.yml -f docker-compose.node.yml --profile full up -d --build
```

Para voltar à de Rust, repita o primeiro comando.

### Banco de dados

O PostgreSQL sobe junto com a loja, sem configuração. A API aplica as migrações de `database/migrations` ao iniciar, e elas também cadastram as peças, o estoque e as fotos.

```bash
docker compose up -d --wait db                       # só o banco, em localhost:5433
docker compose exec db psql -U entrelinha            # abre um terminal SQL
docker compose --profile full down -v                # apaga a loja e todos os dados dela
```

Usuário e banco se chamam `entrelinha`, e a senha vem de `POSTGRES_PASSWORD`. Ela só vale na criação do banco: para trocá-la depois, apague os dados com o último comando.

### Desenvolvimento

**API em Rust:** depois de alterar o código, recompile só a API. O README dela explica [a organização e os testes](apps/api-rust/README.md).

```bash
docker compose --profile full up -d --build api
```

**Loja, com recarga automática:** requer Node.js 22+ e a loja no Docker, de onde vem a API.

```bash
npm install
API_URL=http://localhost:8088 npm run dev:web   # http://localhost:5173
```

**API em Node.js:** veja o [README dela](apps/api/README.md).

### Conta de administrador

O administrador vê todos os pedidos e registra envio e entrega. Crie uma conta pela loja e promova-a, trocando o e-mail:

```bash
docker compose exec db psql -U entrelinha -c "UPDATE users SET role = 'admin' WHERE email = 'email@exemplo.com'"
```

### Testes

```bash
sh apps/api-rust/cargo.sh test    # API em Rust, sem precisar instalar Rust
npm install
npm test -w @entrelinha/web       # telas
```

| Camada | O que cobre |
|---|---|
| Unitários, em Rust | Senha, sessão, limites por IP, estados do pagamento, assinatura do webhook, envio, CEP e frete |
| Telas | Formulários, erros, sessão e textos de cada situação do pedido |
| [Comparação das APIs](benchmark/README.md#como-repetir) | A mesma sequência de 221 chamadas nas duas APIs, com banco e sandbox de verdade: status, corpo, cabeçalhos e cookies precisam ser iguais |
| [Integração da API em Node.js](apps/api/README.md#testes) | Regras de pedido e pagamento, concorrência e falhas do gateway. A comparação acima liga esses resultados à API em Rust |
| Ponta a ponta | A loja completa no navegador, com cada uma das APIs |

O CI roda todas a cada push.

#### UI e UX com Playwright

Os testes de ponta a ponta usam a loja completa rodando no Docker, com qualquer uma das duas APIs, e criam contas e pedidos nela:

```bash
npm install
npx playwright install chromium webkit
LOGINS_PER_MINUTE=1000 WRITES_PER_MINUTE=10000 docker compose --profile full up -d --build --wait
npm run test:e2e
```

| Arquivo | O que verifica |
|---|---|
| `e2e/shop.spec.ts` | **Fluxos**: compra com cada meio de pagamento, recusa, troca de meio, cancelamento, frete, gateway fora do ar, webhook, contas, envio, administração e compra só com o teclado |
| `e2e/bag.spec.ts` | **Sacola em janela**: abrir, fechar, mudar a quantidade, remover e levar o CEP e o frete da peça até o pagamento |
| `e2e/account.spec.ts` | **Conta**: cadastro e login com erros, senha fraca, e-mail repetido, sessão vencida, sair, entrar no meio da compra e link malicioso |
| `e2e/addresses.spec.ts` | **Conta na compra e endereços**: cadastro no checkout, e-mail que já tem conta, entrar de novo com a senha da compra, primeiro endereço como padrão, outro endereço com nome próprio, trocar o padrão, editar e excluir |
| `e2e/gallery.spec.ts` | **Fotos**: carrossel por setas, miniaturas e teclado, lupa que segue o mouse, foto ampliada no toque e carrossel de outras peças |
| `e2e/menu.spec.ts` | **Menu**: categorias, busca, conta e menu lateral do celular, em seis larguras |
| `e2e/mobile.spec.ts` | **Celular**: compra completa por toque, deslizar a foto com o dedo e aparelho deitado (Android e iPhone simulados) |
| `e2e/ux.spec.ts` | **Situações reais**: clique duplo em pagar, erro sem perder o que foi digitado, sacola após recarregar, busca de CEP fora do ar, página que pula ao carregar |
| `e2e/profile.spec.ts` | **Meus dados**: nome, telefone, e-mail e senha, com erros, outros aparelhos desconectados e pagamento de uma compra recusada pelo histórico |
| `e2e/speed.spec.ts` | **Velocidade**: peso máximo da primeira visita, fotos em AVIF, código comprimido, vitrine e foto da peça visíveis antes do JavaScript e todos os arquivos de foto do catálogo |
| `e2e/screens.spec.ts` | **Telas**, em cinco larguras de 320 a 1440 px: rolagem horizontal, texto cortado, alvos de toque de 44 px e acessibilidade (axe, WCAG 2.2 AA) |

`screens.spec.ts` percorre as larguras no desktop e `mobile.spec.ts` roda só nos celulares. Os demais rodam em desktop, Android e iPhone emulados. O relatório traz a imagem de cada tela em cada largura:

```bash
npx playwright show-report
```

A resposta da busca de CEP é simulada nesses testes, para que não dependam de um serviço externo.

## Variáveis de ambiente

| Variável | Uso |
|---|---|
| `POSTGRES_PASSWORD` | Senha do banco no Docker Compose |
| `DATABASE_URL` | Conexão usada pela API em Node.js fora do Docker. No Docker, é montada a partir da senha |
| `DB_POOL` | Conexões com o banco (padrão 10) |
| `PORT` | Porta da API fora do Docker |
| `LOG_LEVEL` | Nível de log da API |
| `ORDER_TTL_MINUTES` | Tempo de reserva do estoque |
| `GATEWAY_BASE_URL`, `GATEWAY_TOKEN` | Endereço e token do gateway. O token só é lido pelo backend |
| `GATEWAY_TIMEOUT_MS` | Tempo limite das chamadas ao gateway |
| `SANDBOX_PORT`, `SANDBOX_TOKEN` | Porta e token fictício do sandbox local |
| `WEBHOOK_URL` | Para onde o sandbox local envia os avisos de pagamento |
| `DOCKER_GATEWAY_BASE_URL` | Endereço do gateway usado pela API dentro do Docker |
| `WEBHOOK_SECRET` | Segredo que assina os webhooks. Vazio desliga a rota |
| `COOKIE_SECURE` | `true` quando a loja estiver em HTTPS |
| `LOGINS_PER_MINUTE`, `WRITES_PER_MINUTE` | Limites por IP |
| `MELHOR_ENVIO_TOKEN`, `MELHOR_ENVIO_CONTACT` | Token de cotação e e-mail de contato exigido pelo Melhor Envio. Sem token, o frete é estimado |
| `MELHOR_ENVIO_BASE_URL`, `SHIPPING_ORIGIN_ZIP` | Endereço do Melhor Envio e CEP de origem |
| `ENABLE_PAYMENT_SIMULATION` | Habilita aprovar/recusar o pagamento manualmente |

## Pagamento

Integração escrita para o **Juntos Se Faz (staging)**, seguindo a [documentação pública](https://www.juntosefaz.com.br/gateway/docs).

**Testado no staging oficial, com token próprio, em 29 e 30/12/2026**, nas duas APIs: criação do pagamento, aprovação, recusa com nova tentativa e cancelamento. No navegador, com a API em Rust publicada, em desktop, Android e iPhone emulados: compra, recusa, nova tentativa com cada meio de pagamento e Pix aprovado.

> **Aviso: sem token, a loja usa uma simulação local, não oficial** (`apps/sandbox`). É o padrão do `.env.example`, porque o token é pessoal e não pode ir para o repositório. Assim, qualquer pessoa executa o projeto sem criar conta no gateway, e o CI testa também as falhas que o staging não permite provocar.
>
> **O que só foi testado no sandbox local:** gateway indisponível ou lento, respostas inválidas e webhooks. O CI não chama o staging oficial.

A API registra em cada pagamento qual dos dois foi usado (`juntosefaz` ou `sandbox-local`), e `GET /api/v1/config` mostra o que está ativo.

### Sandbox local

É um serviço HTTP separado, que reproduz a parte de `/payments` descrita na documentação: autenticação por token, formato das respostas, erros 400, 401, 413 e 422 e ausência de estado. A API usa com ele o mesmo código que usa com o staging oficial (`gateway.rs`).

Ele também provoca falhas, por uma rota que não existe no gateway oficial:

```bash
docker compose exec sandbox node -e "fetch('http://localhost:4010/_sandbox/scenario', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scenario: 'unavailable' }) })"
```

Fora do Docker, com `npm run dev:sandbox`, a mesma rota responde em `localhost:4010`. Para voltar ao normal, envie `normal`.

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

No Docker, defina o mesmo endereço em `DOCKER_GATEWAY_BASE_URL`. Depois, recrie os contêineres com `docker compose --profile full up -d`.

Os testes de ponta a ponta esperam o sandbox local, porque provocam falhas nele. Eles também esperam o frete estimado. Com tokens no `.env`, suba a loja para os testes assim, sem editar o arquivo:

```bash
DOCKER_GATEWAY_BASE_URL= GATEWAY_TOKEN= SANDBOX_TOKEN= MELHOR_ENVIO_TOKEN= \
  LOGINS_PER_MINUTE=1000 WRITES_PER_MINUTE=10000 docker compose --profile full up -d --build --wait
```

### Fluxo

```
sacola → POST /orders            reserva o estoque       pedido: awaiting_payment
       → POST /orders/:id/payments  gateway: POST /payments  pagamento: creating → pending
       → decisão do banco        gateway: /approve | /decline
            approved             pagamento: approved     pedido: paid
            declined             pagamento: declined     pedido continua aberto para nova tentativa
       → cancelamento            gateway: /cancel        estoque devolvido
       → prazo esgotado          pedido: expired         estoque devolvido

pedido pago → envio: preparing → shipped → delivered     registrado pelo administrador
```

### O staging não guarda estado

Segundo a documentação, o staging não persiste pagamentos, `GET /payments/:id` responde `pending` para qualquer id e não há validação de transições. Consequências no projeto:

- **O banco da aplicação é a fonte da verdade.** Consultar o gateway poderia "desfazer" um pagamento aprovado.
- **Só o Pix tem comportamento próprio.** O campo `method` aceita qualquer texto: em 30/12/2026, `credit_card`, `debit_card`, `boleto` e até um nome inventado responderam 201, sem dados de cartão, parcelas ou linha digitável. Por isso cartão e boleto aparecem na loja como **simulados**: a API registra só o nome do meio, a decisão vem do simulador e nenhum dado de cartão é pedido, aceito ou guardado.
- **A documentação não define avisos de pagamento.** Existe um recurso `/webhooks`, com as mesmas respostas simuladas dos demais, mas sem endereço de entrega, eventos ou assinatura. O formato usado aqui é uma proposta própria, enviada só pelo sandbox local (veja abaixo). A decisão do banco é simulada por `POST /orders/:id/simulate`, que chama o gateway pelo backend. A rota responde 404 se `ENABLE_PAYMENT_SIMULATION` não for `true`.
- **As transições são validadas aqui**, em `payments.rs`.

### Webhooks

`POST /api/v1/webhooks/payments` recebe avisos de mudança de estado. O cabeçalho `X-Webhook-Signature: t=<segundos>,v1=<hex>` traz o HMAC-SHA256 de `<t>.<corpo bruto>`. Assinatura inválida ou com mais de 5 minutos responde 401.

Cada evento é gravado uma única vez. Eventos repetidos, atrasados ou que contrariem a máquina de estados respondem 200 e não mudam nada. Id e valor precisam coincidir com o pagamento registrado.

Para o sandbox enviar um aviso assinado à API:

```bash
docker compose exec sandbox node -e "fetch('http://localhost:4010/_sandbox/webhooks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: '<id no gateway>', reference: '<id do pagamento>', amount: 102.80, status: 'approved' }) })"
```

### Conta e endereços

- **Toda compra pertence a uma conta.** Quem não entrou escolhe uma senha no próprio checkout, junto com os dados da compra, e a conta é criada antes do pedido. A API recusa pedido sem sessão (401).
- **Se o e-mail já tem conta,** a loja pede a senha ali mesmo, sem perder as peças nem o que foi digitado.
- **A primeira compra guarda** o telefone e o endereço, que vira o padrão. Nas seguintes, os dados já vêm preenchidos.
- **Até 10 endereços por conta,** chamados de Casa, Trabalho ou como a pessoa quiser, no checkout ou em `/enderecos`. O banco garante um único padrão por conta. Ao excluir o padrão, o mais recente assume.
- **Em `/conta` a pessoa altera** nome, telefone, e-mail e senha. Trocar e-mail ou senha exige a senha atual, e a troca de senha encerra as sessões dos outros aparelhos.
- **Compra recusada continua aberta** até o fim do prazo de reserva (`ORDER_TTL_MINUTES`). Dá para pagar de novo, com qualquer meio, pela página do pedido ou pelo histórico.
- **A conta criada na compra já fica aberta,** e a página do pedido avisa.
- **O pedido guarda uma cópia do endereço.** Editar ou excluir um endereço não muda pedidos já feitos.

### CEP e frete

- **Endereço:** ao completar o CEP, a API consulta o [ViaCEP](https://viacep.com.br) e, se ele falhar, a [BrasilAPI](https://brasilapi.com.br). As duas são gratuitas e não pedem cadastro. A resposta fica em cache, e uma UF que não corresponda ao CEP é recusada. Se nenhuma responder, a pessoa preenche o endereço à mão.
- **Frete:** cotado no [Melhor Envio](https://docs.melhorenvio.com.br) (PAC e SEDEX, ambiente de testes), pelas medidas e pelo peso das peças embaladas. Só CEP, medidas, peso e valor das peças são enviados, nunca dados de quem compra. **Testado no serviço real em 29/12/2026.**
- **O CEP vale para a loja toda.** Informado na página da peça ou na janela da sacola, ele segue até o pagamento, junto com o tipo de entrega. Fica guardado só no navegador.
- **Sem token, ou se a transportadora falhar,** a API usa uma tabela própria por região e peso (`shipping.rs`), e a loja avisa "Valores estimados". Depois de uma falha, espera 30 segundos antes de tentar a transportadora de novo.
- **Configuração:** crie uma conta gratuita no [ambiente de testes](https://sandbox.melhorenvio.com.br), gere um token só com a permissão `shipping-calculate` e preencha `MELHOR_ENVIO_TOKEN` e `MELHOR_ENVIO_CONTACT` no `.env`.
- **O frete não muda em silêncio.** A cotação vale por 10 minutos. Se o valor não for mais o que a pessoa viu, o pedido responde 409 (`shipping_changed`) e a loja mostra o novo.
- **O valor cobrado é sempre recalculado ao criar o pedido.** O cliente envia só o tipo de entrega.

## Decisões de arquitetura

```
apps/api-rust      API em Rust
apps/api           a mesma API em Node.js
apps/sandbox       simulação local do gateway
apps/web           loja
contract/          OpenAPI, servido pelas duas APIs
database/          migrações, aplicadas pelas duas APIs
e2e/               testes no navegador
benchmark/         comparação de desempenho e de respostas
```

- **Sandbox como serviço, e não como classe dentro da API**: rede, autenticação, timeout e respostas inválidas são exercitados de verdade.
- **Gateway isolado em um módulo** (`gateway.rs`), que confere valor, referência e estado de cada resposta. Trocar de provedor não afeta as regras do pedido.
- **Rust sem ORM e sem camadas extras**: cada módulo reúne as regras e o SQL de um assunto, e `routes.rs` só lê a requisição e confere a sessão.
- **Duas APIs, um contrato**: o OpenAPI, as migrações e a loja são os mesmos, e o CI falha se as respostas divergirem.
- **Idempotência**: `POST /orders` exige `Idempotency-Key`. Repetir o envio devolve o mesmo pedido; a mesma chave com outros dados responde 409.
- **Uma cobrança ativa por pedido**, garantida por índice único parcial, mesmo com cliques simultâneos.
- **Estoque reservado com lock de linha** e `CHECK (stock >= 0)` como última barreira.
- **A chamada ao gateway fica fora da transação**, para não segurar locks enquanto a rede responde.
- **Preço e total vêm do banco**, em centavos inteiros. O cliente envia só variante, quantidade e tipo de entrega.
- **Na dúvida, não aprova**: timeout, resposta inesperada ou pedido vencido nunca resultam em `paid`.
- **Senha segura no cadastro**: 10 caracteres ou mais, com maiúscula, minúscula, número e caractere especial. A tela marca cada requisito enquanto a pessoa digita, e a API é quem recusa.
- **Senhas com scrypt** e sessão em cookie `HttpOnly`, `SameSite=Lax`. O banco guarda só o hash do token.
- **Pedido de outra conta responde 404**, e não 403, para não confirmar que ele existe.
- **O envio tem estado próprio**, separado do pagamento. Uma `CHECK` garante que só pedido pago tem envio, e cada etapa só pode vir da anterior.
- **O endereço só aparece** para o dono do pedido, com conta, e para administradores.
- **A busca acontece no banco**, com `unaccent`, e a ordenação usa uma lista fechada de opções.
- **Fotos em AVIF, em quatro tamanhos,** com WebP para navegadores antigos. O navegador baixa só o tamanho que vai mostrar.
- **A abertura da vitrine e a foto principal de cada peça vêm prontas no HTML,** montado no build, e aparecem antes do JavaScript. As outras telas ficam em um arquivo à parte, baixado depois da primeira.
- **Cada resposta traz `X-Request-Id`**, o mesmo id dos logs estruturados.

### Velocidade

Mesma máquina, celular simulado (Pixel 7, rede de 1,6 Mbps com 150 ms de latência, CPU 4 vezes mais lenta), sem nada em cache, mediana de 5 visitas. O "antes" é de 30/12/2026, e o "depois", de 31/12/2026, com a API em Rust:

| Página | Foto principal visível (LCP) | Total baixado |
|---|--:|--:|
| Vitrine, antes | 3,5 s | 784 KB |
| Vitrine, depois | 1,2 s | 268 KB |
| Peça (Camisa Margem), antes | 8,5 s | 1.503 KB |
| Peça (Camisa Margem), depois | 1,4 s | 387 KB |

### Limitações conhecidas

- Pedidos antigos, de quando era possível comprar sem conta, são abertos a quem tem o link (UUID aleatório); por isso o e-mail sai mascarado e o endereço não é devolvido.
- Não há confirmação de e-mail nem recuperação de senha.
- As medidas das peças embaladas são estimadas, e o ambiente de testes do Melhor Envio pode ter preços diferentes dos reais.
- Os limites por IP ficam na memória de cada processo.
- Se a API cair durante a criação do Pix, a cobrança pode existir no gateway sem registro do id. A tentativa é marcada como falha após 1 minuto e pode ser refeita.

## API

Documentação navegável em http://localhost:8088/api/v1/docs com link no rodapé da loja. A especificação OpenAPI 3.1 está em `GET /api/v1/openapi.json`.

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/v1/products?category=&q=&sort=` | Lista, busca e ordena produtos |
| GET | `/api/v1/products/:slug` | Detalha um produto |
| GET | `/api/v1/shipping/address/:zip` | Busca o endereço pelo CEP |
| GET | `/api/v1/shipping/quote?zip=&items=1:2` | Calcula o frete dos itens (`variante:quantidade`) |
| POST | `/api/v1/orders` | Cria o pedido (exige conta) |
| GET | `/api/v1/orders/:id` | Consulta pedido e pagamento |
| POST | `/api/v1/orders/:id/payments` | Inicia o pagamento: `{"method":"pix"}` (padrão), `credit_card`, `debit_card` ou `boleto` |
| POST | `/api/v1/orders/:id/cancel` | Cancela o pedido |
| GET | `/api/v1/orders/:id/payments` | Transações do pedido, com a trilha de estados |
| GET | `/api/v1/orders?status=&fulfillment=&page=&pageSize=` | Histórico da conta |
| GET | `/api/v1/admin/orders` | Todos os pedidos, só para administradores |
| POST | `/api/v1/admin/orders/:id/fulfillment` | Registra envio ou entrega, só para administradores |
| POST | `/api/v1/auth/register`, `/login`, `/logout` | Conta e sessão |
| GET | `/api/v1/auth/me` | Conta atual |
| PUT | `/api/v1/auth/me` | Altera nome e telefone |
| PUT | `/api/v1/auth/email`, `/password` | Troca e-mail ou senha, com a senha atual |
| GET, POST | `/api/v1/addresses` | Endereços da conta |
| PUT, DELETE | `/api/v1/addresses/:id` | Altera ou exclui um endereço |
| POST | `/api/v1/addresses/:id/default` | Torna o endereço padrão |
| POST | `/api/v1/webhooks/payments` | Avisos assinados do gateway |
| POST | `/api/v1/orders/:id/simulate` | Só em testes: `{"action":"approve"}` ou `"decline"` |

```bash
# Cria a conta e guarda a sessão em cookies.txt
curl -c cookies.txt -X POST http://localhost:8088/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"name": "Clarice Teste", "email": "clarice@example.com", "password": "Uma senha l0nga!"}'

curl -b cookies.txt -X POST http://localhost:8088/api/v1/orders \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: 3f0c8a52-6a0e-4c0e-9d57-0d3a4c1b7e11' \
  -d '{
    "customer": {"name": "Clarice Teste", "email": "clarice@example.com", "phone": "11912345678"},
    "shipping": {"zip": "01310100", "street": "Av. Paulista", "number": "1000", "district": "Bela Vista", "city": "São Paulo", "state": "SP"},
    "delivery": "economy",
    "items": [{"variantId": 1, "quantity": 1}]
  }'
```

```json
{
  "data": {
    "id": "8d1cda2e-f049-42ca-8838-9ae2ab2a3b43",
    "status": "awaiting_payment",
    "totalCents": 10280,
    "expiresAt": "2026-12-28T20:54:00.000Z",
    "createdAt": "2026-12-28T20:39:00.000Z",
    "customerEmail": "c•••@example.com",
    "items": [{"productName": "Camiseta Nota de Rodapé", "size": "P", "unitPriceCents": 8990, "quantity": 1}],
    "delivery": {"service": "economy", "priceCents": 1290, "days": 4},
    "fulfillment": null,
    "recipient": {
      "name": "Clarice Teste",
      "address": {"zip": "01310100", "street": "Av. Paulista", "number": "1000", "complement": "", "district": "Bela Vista", "city": "São Paulo", "state": "SP"}
    },
    "payment": null
  }
}
```

Erros seguem o formato `{"error": {"code": "out_of_stock", "message": "..."}}`. Em erros de validação (422), `fields` lista cada campo.

## Fotos

As fotos são do [Pexels](https://www.pexels.com/license/), que permite usar e editar sem custo. Elas foram recortadas em 4:5 e salvas em WebP, com 1600 px. `npm run photos` gera a partir delas as versões em AVIF, de 360 a 1600 px. Todos os arquivos estão no repositório, e as migrações cadastram as peças, o estoque e as fotos: uma instalação nova já abre com a vitrine completa. As pessoas fotografadas não têm relação com a loja, que é fictícia.

| Peça | Autoria | Originais |
|---|---|---|
| Camiseta Nota de Rodapé | [MART PRODUCTION](https://www.pexels.com/@mart-production/) | [9558265](https://www.pexels.com/photo/9558265/), [9558761](https://www.pexels.com/photo/9558761/), [9558584](https://www.pexels.com/photo/9558584/), [9558899](https://www.pexels.com/photo/9558899/) |
| Moletom Capítulo Um | [Angela Roma](https://www.pexels.com/@angela-roma/) | [7479820](https://www.pexels.com/photo/7479820/), [7479808](https://www.pexels.com/photo/7479808/), [7480080](https://www.pexels.com/photo/7480080/), [7479843](https://www.pexels.com/photo/7479843/) |
| Camisa Margem | [eduardo199o9](https://www.pexels.com/@eduardo199o9-178988127/) | [37741911](https://www.pexels.com/photo/37741911/), [37741913](https://www.pexels.com/photo/37741913/), [37741917](https://www.pexels.com/photo/37741917/), [37741914](https://www.pexels.com/photo/37741914/) |
| Bolsa Biblioteca | [Artem Podrez](https://www.pexels.com/@artempodrez/) | [6786904](https://www.pexels.com/photo/6786904/), [6786900](https://www.pexels.com/photo/6786900/), [6786901](https://www.pexels.com/photo/6786901/), [6787035](https://www.pexels.com/photo/6787035/) |
| Boné Parênteses | [MART PRODUCTION](https://www.pexels.com/@mart-production/) | [9558763](https://www.pexels.com/photo/9558763/), [9558600](https://www.pexels.com/photo/9558600/), [9558255](https://www.pexels.com/photo/9558255/), [9558688](https://www.pexels.com/photo/9558688/) |
| Meia Ponto e Vírgula | [cottonbro studio](https://www.pexels.com/@cottonbro/) | [6727415](https://www.pexels.com/photo/6727415/), [6727414](https://www.pexels.com/photo/6727414/), [6727408](https://www.pexels.com/photo/6727408/) |

## Uso de inteligência artificial

- **Ferramenta:** Claude Code (Anthropic).
- **Onde foi usada:** leitura do enunciado e da documentação do gateway, arquitetura, código das duas APIs e do frontend, design, escolha e recorte das fotos, testes e esta documentação. A versão inicial foi gerada com a ferramenta, a partir da direção de produto definida por mim (loja de vestuário e acessórios).
- **Validação feita com a ferramenta:** testes automatizados contra PostgreSQL real e contra o sandbox por HTTP, medição de desempenho e comparação automática das respostas das duas APIs, testes de ponta a ponta no navegador, em desktop, Android e iPhone emulados, compras no staging oficial e uma instalação do zero, a partir do repositório, seguindo este README.
- **Minha revisão:**
  - **O que decidi:** o tema da loja, os serviços de CEP e frete e as contas e credenciais usadas no Juntos Se Faz e no Melhor Envio. Comecei a API em Node.js, pedi uma segunda versão em Rust para comparar o desempenho e, com os resultados, escolhi apresentar a de Rust.
  - **O que testei à mão:** a loja no navegador, com busca, escolha de tamanho, CEP, frete e a compra até o Pix aprovado no staging.
  - **O que mudei depois de usar:** pedi frete já na página da peça e na sacola, sacola em janela além da página própria, ícone para remover itens, regras de senha segura e botão para mostrar a senha. No visual, pedi fotos reais, carrossel, lupa, fotos do mesmo tamanho, quatro peças por linha, botão de sair e um menu novo. Por fim, pedi conta obrigatória ao finalizar a compra, vários endereços por conta, carregamento mais rápido, com imagens comprimidas, cartão e boleto simulados, uma página para alterar os dados da conta e que o botão de sair levasse sempre ao login.
