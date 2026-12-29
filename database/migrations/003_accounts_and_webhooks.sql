CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  -- Só o hash do token: um vazamento do banco não entrega sessões válidas.
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_by_user ON sessions (user_id);

-- Nulo quando a compra é feita sem conta.
ALTER TABLE orders ADD COLUMN user_id uuid REFERENCES users(id);
CREATE INDEX orders_by_user ON orders (user_id, created_at DESC);
CREATE INDEX orders_by_date ON orders (created_at DESC);

-- A chave primária é o que torna a entrega repetida de um webhook inofensiva.
CREATE TABLE webhook_events (
  id          text PRIMARY KEY,
  payment_id  uuid NOT NULL REFERENCES payments(id),
  status      text NOT NULL,
  outcome     text NOT NULL CHECK (outcome IN ('applied', 'ignored')),
  received_at timestamptz NOT NULL DEFAULT now()
);
