-- Cartão e boleto são simulados: guardamos só o nome do meio, nunca dados de cartão.
ALTER TABLE payments ADD CONSTRAINT payments_method_check
  CHECK (method IN ('pix', 'credit_card', 'debit_card', 'boleto'));
