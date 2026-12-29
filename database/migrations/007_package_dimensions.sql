-- Medidas da peça embalada, em centímetros. A transportadora cobra por peso e volume.
ALTER TABLE products
  ADD COLUMN width_cm  integer NOT NULL DEFAULT 25 CHECK (width_cm > 0),
  ADD COLUMN height_cm integer NOT NULL DEFAULT 5  CHECK (height_cm > 0),
  ADD COLUMN length_cm integer NOT NULL DEFAULT 30 CHECK (length_cm > 0);
UPDATE products p SET width_cm = d.width, height_cm = d.height, length_cm = d.length
FROM (VALUES
  ('tee', 25, 3, 30), ('hoodie', 32, 8, 40), ('shirt', 26, 4, 34),
  ('tote', 32, 4, 38), ('cap', 20, 13, 28), ('socks', 12, 3, 22)
) AS d(illustration, width, height, length)
WHERE d.illustration = p.illustration;
