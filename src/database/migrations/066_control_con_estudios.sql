-- Próximo control "cuando tenga los estudios realizados" (sin fecha fija): se le recuerda a los N días
ALTER TABLE consulta_seguimientos ADD COLUMN IF NOT EXISTS control_con_estudios BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE consulta_seguimientos ADD COLUMN IF NOT EXISTS control_estudios TEXT;
