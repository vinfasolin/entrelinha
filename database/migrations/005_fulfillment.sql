-- O envio tem estado próprio: o do pagamento continua final e não se mistura com ele.
ALTER TABLE orders
  ADD COLUMN fulfillment   text CHECK (fulfillment IN ('preparing', 'shipped', 'delivered')),
  ADD COLUMN tracking_code text,
  ADD COLUMN shipped_at    timestamptz,
  ADD COLUMN delivered_at  timestamptz;

UPDATE orders SET fulfillment = 'preparing' WHERE status = 'paid';

-- Todo pedido pago tem envio, e só ele.
ALTER TABLE orders ADD CONSTRAINT fulfillment_only_when_paid
  CHECK ((status = 'paid') = (fulfillment IS NOT NULL));
CREATE INDEX orders_by_fulfillment ON orders (fulfillment, created_at DESC) WHERE fulfillment IS NOT NULL;
