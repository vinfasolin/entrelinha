CREATE TABLE products (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug         text NOT NULL UNIQUE,
  name         text NOT NULL,
  category     text NOT NULL CHECK (category IN ('vestuario', 'acessorios')),
  description  text NOT NULL,
  composition  text NOT NULL,
  care         text NOT NULL,
  -- Dinheiro sempre em centavos inteiros: evita erro de ponto flutuante.
  price_cents  integer NOT NULL CHECK (price_cents > 0),
  illustration text NOT NULL,
  color        text NOT NULL,
  active       boolean NOT NULL DEFAULT true
);

CREATE TABLE product_variants (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id integer NOT NULL REFERENCES products(id),
  size       text NOT NULL,
  position   integer NOT NULL DEFAULT 0,
  -- Última barreira contra venda acima do estoque.
  stock      integer NOT NULL CHECK (stock >= 0),
  UNIQUE (product_id, size)
);

CREATE TABLE orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status          text NOT NULL DEFAULT 'awaiting_payment'
                  CHECK (status IN ('awaiting_payment', 'paid', 'cancelled', 'expired')),
  customer_name   text NOT NULL,
  customer_email  text NOT NULL,
  customer_phone  text NOT NULL,
  shipping        jsonb NOT NULL,
  total_cents     integer NOT NULL CHECK (total_cents > 0),
  idempotency_key uuid NOT NULL UNIQUE,
  request_hash    text NOT NULL,
  expires_at      timestamptz NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_to_expire ON orders (expires_at) WHERE status = 'awaiting_payment';

CREATE TABLE order_items (
  order_id         uuid NOT NULL REFERENCES orders(id),
  variant_id       integer NOT NULL REFERENCES product_variants(id),
  -- Nome, tamanho e preço são copiados: o pedido não muda se o catálogo mudar.
  product_name     text NOT NULL,
  size             text NOT NULL,
  unit_price_cents integer NOT NULL CHECK (unit_price_cents > 0),
  quantity         integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_id, variant_id)
);

CREATE TABLE payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     uuid NOT NULL REFERENCES orders(id),
  provider     text NOT NULL,
  provider_id  text,
  status       text NOT NULL DEFAULT 'creating'
               CHECK (status IN ('creating', 'pending', 'approved', 'declined',
                                 'failed', 'cancelled', 'expired')),
  method       text NOT NULL DEFAULT 'pix',
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  pix_code     text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_id)
);
CREATE INDEX payments_by_order ON payments (order_id, created_at DESC);
-- No máximo uma cobrança em aberto ou aprovada por pedido, garantido pelo banco.
CREATE UNIQUE INDEX payments_one_active_per_order
  ON payments (order_id) WHERE status IN ('creating', 'pending', 'approved');

-- Trilha de auditoria das mudanças de estado.
CREATE TABLE payment_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_id  uuid NOT NULL REFERENCES payments(id),
  from_status text,
  to_status   text NOT NULL,
  source      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_events_by_payment ON payment_events (payment_id, id);
