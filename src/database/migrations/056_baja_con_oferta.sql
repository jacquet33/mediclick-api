-- Baja de suscripción con motivo y oferta de retención
CREATE TABLE IF NOT EXISTS cancelaciones (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  motivo VARCHAR(40) NOT NULL,
  detalle TEXT,
  oferta VARCHAR(30),              -- descuento | bajar_plan | ayuda
  resultado VARCHAR(20) NOT NULL,  -- cancelo | acepto_oferta
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cancel_doc ON cancelaciones (doctor_id, created_at DESC);
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS descuento_original NUMERIC(12,2);  -- monto a restaurar después del mes con descuento
