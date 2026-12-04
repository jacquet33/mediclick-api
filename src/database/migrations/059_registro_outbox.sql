-- Outbox del registro de actividad: cada evento se guarda al instante acá (sin bloqueo) y el worker
-- lo encadena en registro_actividad en el orden en que llegó. Si un proceso se cae, no se pierde nada.
CREATE TABLE IF NOT EXISTS registro_actividad_pendientes (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL,
  actor_tipo VARCHAR(20) NOT NULL,
  actor_id UUID,
  accion VARCHAR(40) NOT NULL,
  recurso VARCHAR(40),
  recurso_id TEXT,
  ip VARCHAR(64),
  clave_id VARCHAR(16) NOT NULL,
  detalle_cifrado TEXT
);
CREATE INDEX IF NOT EXISTS idx_rap_recurso ON registro_actividad_pendientes (recurso, recurso_id);
-- Los pendientes no se pueden modificar: solo insertar y (el worker, al encadenarlos) borrar
CREATE OR REPLACE FUNCTION registro_pendientes_sin_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'registro_actividad_pendientes no se puede modificar';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_rap_sin_update ON registro_actividad_pendientes;
CREATE TRIGGER trg_rap_sin_update BEFORE UPDATE ON registro_actividad_pendientes FOR EACH ROW EXECUTE FUNCTION registro_pendientes_sin_update();
