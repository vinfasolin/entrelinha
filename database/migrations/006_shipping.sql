ALTER TABLE products ADD COLUMN weight_grams integer NOT NULL DEFAULT 300 CHECK (weight_grams > 0);
UPDATE products p SET weight_grams = w.grams
FROM (VALUES ('tee', 200), ('hoodie', 650), ('shirt', 250), ('tote', 400), ('cap', 120), ('socks', 60)) AS w(illustration, grams)
WHERE w.illustration = p.illustration;

-- O frete é copiado para o pedido: mudar a tabela não altera compras já feitas.
ALTER TABLE orders
  ADD COLUMN shipping_cents   integer NOT NULL DEFAULT 0 CHECK (shipping_cents >= 0),
  -- Nulos nos pedidos anteriores à cobrança de frete.
  ADD COLUMN shipping_service text CHECK (shipping_service IN ('economy', 'express')),
  ADD COLUMN shipping_days    integer CHECK (shipping_days > 0);
