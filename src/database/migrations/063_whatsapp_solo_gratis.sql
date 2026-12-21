-- Modo "sin costo" de WhatsApp: no se mandan plantillas pagas. El paciente escribe primero (botón en la
-- confirmación del turno) y las respuestas dentro de las 24 h son gratis. Los recordatorios que no entran
-- en esa ventana quedan en el Dashboard para enviarlos con un botón desde la app (también gratis).
ALTER TABLE doctor_reminder_settings ADD COLUMN IF NOT EXISTS wa_solo_gratis BOOLEAN NOT NULL DEFAULT false;
