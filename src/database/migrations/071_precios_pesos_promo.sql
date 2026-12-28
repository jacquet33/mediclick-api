-- Dic 2026: precios fijos en pesos ($16.000 / $38.000 / $86.000) y promo de verano.
-- Solo agrega columnas y agranda una: no borra ni cambia datos.
-- price_usd era DECIMAL(6,2) (máximo 9.999,99) y los planes en pesos no entraban: se agranda.
ALTER TABLE subscriptions ALTER COLUMN price_usd TYPE NUMERIC(12,2);
-- Precio de lista (sin descuento), monto que se está cobrando hoy y desde cuándo corre la promo
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS precio_lista NUMERIC(12,2);
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS monto_actual NUMERIC(12,2);
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS promo_inicio TIMESTAMPTZ;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS monto_actualizado_at TIMESTAMPTZ;
