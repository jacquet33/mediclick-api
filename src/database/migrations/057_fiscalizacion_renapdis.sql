-- Requisitos de ReNaPDiS (Res. 2214/2025 y Disp. 1/2025 DNSISA)

-- Receta: fecha de inicio de vigencia, tipo (medicamento | práctica), condición de expendio y cobertura usada
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS tipo VARCHAR(20) NOT NULL DEFAULT 'medicamento';      -- medicamento | practica
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS condicion_expendio VARCHAR(20);                       -- libre | bajo_receta | archivada (solo medicamentos)
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS cobertura_nombre VARCHAR(200);                        -- NULL = sin cobertura (particular)
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS cobertura_plan VARCHAR(100);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS cobertura_afiliado VARCHAR(50);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS segundo_factor VARCHAR(10);                           -- email | totp
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS firma_v3 BOOLEAN;                                     -- firma que incluye vigencia, tipo y cobertura
UPDATE prescriptions SET starts_at = issued_at WHERE starts_at IS NULL;

ALTER TABLE prescription_items ADD COLUMN IF NOT EXISTS codigo VARCHAR(40);                              -- código de nomenclador de la práctica

-- Paciente: coberturas adicionales (la principal sigue en insurance_*)
ALTER TABLE patients ADD COLUMN IF NOT EXISTS coberturas_extra JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Contraseña que cumple la política (10+ caracteres, mayúscula, número y símbolo)
ALTER TABLE doctors ADD COLUMN IF NOT EXISTS clave_segura BOOLEAN;

-- Recuperar contraseña por mail
CREATE TABLE IF NOT EXISTS clave_recuperaciones (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email VARCHAR(255) NOT NULL,
  user_id UUID NOT NULL,
  user_type VARCHAR(20) NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expira_at TIMESTAMPTZ NOT NULL,
  usado_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_clave_rec_email ON clave_recuperaciones (email, created_at DESC);

-- Doble factor: TOTP (app de autenticación) y códigos por mail
CREATE TABLE IF NOT EXISTS segundo_factor (
  doctor_id UUID PRIMARY KEY REFERENCES doctors(id) ON DELETE CASCADE,
  totp_secreto TEXT,                 -- cifrado AES-256-GCM
  totp_activo BOOLEAN NOT NULL DEFAULT false,
  totp_ultimo_paso BIGINT,           -- evita reusar el mismo código
  activado_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS segundo_factor_codigos (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  codigo_hash TEXT NOT NULL,
  expira_at TIMESTAMPTZ NOT NULL,
  intentos INT NOT NULL DEFAULT 0,
  usado_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sf_codigos_doc ON segundo_factor_codigos (doctor_id, created_at DESC);
-- Sesión de prescripción: se abre con el segundo factor y se cierra sola tras 30 min sin uso
CREATE TABLE IF NOT EXISTS segundo_factor_sesiones (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  metodo VARCHAR(10) NOT NULL,
  ultimo_uso_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expira_at TIMESTAMPTZ NOT NULL,
  cerrada_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sf_ses_doc ON segundo_factor_sesiones (doctor_id);

-- Registro de actividad inalterable: cada fila encadena el hash de la anterior y guarda el detalle cifrado (AES-256-GCM)
CREATE TABLE IF NOT EXISTS registro_actividad (
  n BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_tipo VARCHAR(20) NOT NULL,     -- doctor | staff | patient | farmacia | publico | sistema
  actor_id UUID,
  accion VARCHAR(40) NOT NULL,         -- login | login_fallido | segundo_factor | receta_emitida | receta_consultada | receta_anulada | receta_verificada | dispensa | ...
  recurso VARCHAR(40),
  recurso_id TEXT,
  ip VARCHAR(64),
  clave_id VARCHAR(16) NOT NULL,       -- qué clave cifró el detalle
  detalle_cifrado TEXT,                -- base64(iv | tag | datos)
  hash_anterior CHAR(64) NOT NULL,
  hash CHAR(64) NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_ra_recurso ON registro_actividad (recurso, recurso_id);
CREATE INDEX IF NOT EXISTS idx_ra_actor ON registro_actividad (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ra_accion ON registro_actividad (accion, created_at DESC);

CREATE OR REPLACE FUNCTION registro_actividad_inmutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'registro_actividad es de solo agregado: no se puede modificar ni borrar';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_ra_inmutable ON registro_actividad;
CREATE TRIGGER trg_ra_inmutable BEFORE UPDATE OR DELETE ON registro_actividad FOR EACH ROW EXECUTE FUNCTION registro_actividad_inmutable();
DROP TRIGGER IF EXISTS trg_ra_truncate ON registro_actividad;
CREATE TRIGGER trg_ra_truncate BEFORE TRUNCATE ON registro_actividad FOR EACH STATEMENT EXECUTE FUNCTION registro_actividad_inmutable();

-- Sello diario del registro (el último hash de cada día, enviado por mail a los administradores)
CREATE TABLE IF NOT EXISTS registro_actividad_sellos (
  dia DATE PRIMARY KEY,
  hasta_n BIGINT NOT NULL,
  hash CHAR(64) NOT NULL,
  filas BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Monitoreo de disponibilidad para la página pública de estado
CREATE TABLE IF NOT EXISTS estado_chequeos (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  servicio VARCHAR(30) NOT NULL,       -- api | base | verificacion | repositorio
  ok BOOLEAN NOT NULL,
  ms INT,
  detalle VARCHAR(200)
);
CREATE INDEX IF NOT EXISTS idx_estado_srv ON estado_chequeos (servicio, created_at DESC);
