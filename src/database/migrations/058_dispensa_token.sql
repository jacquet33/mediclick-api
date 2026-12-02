-- Res. 638/2026 MS: identificación del paciente con token digital en la dispensa, retiro por terceros
-- autorizados, registro del DNI de quien retira y datos de facturación de cada dispensa.

-- Enlace personal de retiro del paciente (muestra el token que cambia cada minuto)
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS retiro_hash CHAR(64);        -- sha256 del id del enlace (para buscarlo)
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS retiro_id_cifrado TEXT;      -- id del enlace, cifrado AES-256-GCM (para reenviarlo)
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS retiro_nonce VARCHAR(64);    -- semilla del token
CREATE UNIQUE INDEX IF NOT EXISTS idx_rx_retiro_hash ON prescriptions (retiro_hash) WHERE retiro_hash IS NOT NULL;

-- Personas que el paciente autorizó a retirar en su nombre
CREATE TABLE IF NOT EXISTS retiro_delegaciones (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  prescription_id UUID NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  dni VARCHAR(12) NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  vinculo VARCHAR(60),
  creada_ip VARCHAR(64),
  revocada_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_retiro_deleg_rx ON retiro_delegaciones (prescription_id);

-- Quién retiró, cómo se identificó y la facturación de cada dispensa
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS retira_dni VARCHAR(12);
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS retira_nombre VARCHAR(160);
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS retira_tipo VARCHAR(10);          -- titular | tercero
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS delegacion_id UUID REFERENCES retiro_delegaciones(id);
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS identificacion VARCHAR(20);       -- token | contingencia | sin_token (recetas anteriores)
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS contingencia_motivo VARCHAR(300);
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS factura_tipo VARCHAR(30);
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS factura_numero VARCHAR(40);
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS factura_fecha DATE;
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS importe_total NUMERIC(14,2);
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS importe_cobertura NUMERIC(14,2);
ALTER TABLE prescription_dispensations ADD COLUMN IF NOT EXISTS importe_paciente NUMERIC(14,2);
