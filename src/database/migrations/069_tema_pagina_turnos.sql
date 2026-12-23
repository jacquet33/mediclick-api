-- Colores propios de la página de turnos de cada profesional: {"primario":"#7B93E6","fondo":"#FBF6F3"}
ALTER TABLE booking_settings ADD COLUMN IF NOT EXISTS tema JSONB;
