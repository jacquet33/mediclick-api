-- Aviso del turno por email (con invitación de calendario) y quién confirmó por qué canal
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS email_confirmacion_at TIMESTAMPTZ;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS email_recordatorio_at TIMESTAMPTZ;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS confirmado_por TEXT;
