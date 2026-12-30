-- Preenchido na primeira compra e atualizado nas seguintes.
ALTER TABLE users ADD COLUMN phone text;

CREATE TABLE addresses (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- "Casa", "Trabalho" ou o nome que a pessoa quiser.
  label      text NOT NULL,
  zip        text NOT NULL,
  street     text NOT NULL,
  number     text NOT NULL,
  complement text NOT NULL,
  district   text NOT NULL,
  city       text NOT NULL,
  state      text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX addresses_by_user ON addresses (user_id, created_at);
-- No máximo um endereço padrão por conta, garantido pelo banco.
CREATE UNIQUE INDEX addresses_one_default ON addresses (user_id) WHERE is_default;
