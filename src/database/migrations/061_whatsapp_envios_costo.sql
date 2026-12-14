-- Para medir el costo real de WhatsApp: cada envío queda marcado como pago (plantilla) o gratis
-- (respuesta dentro de las 24 h desde el último mensaje del paciente).
ALTER TABLE whatsapp_envios ADD COLUMN IF NOT EXISTS cobrable BOOLEAN NOT NULL DEFAULT true;
