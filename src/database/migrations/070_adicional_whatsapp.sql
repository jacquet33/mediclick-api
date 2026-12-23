-- Adicional "Avisos automáticos por WhatsApp" (+US$ 7 por mes): misma suscripción, producto con sufijo _wa.
-- Los montos en pesos los actualiza la cotización del dólar. Las suscripciones existentes no cambian.
INSERT INTO mp_plans (internal_plan, name, description, amount) VALUES
  ('pro_wa', 'TusRecetasMed Profesional + WhatsApp', 'Plan Profesional con avisos automáticos por WhatsApp', 36400),
  ('centro_wa', 'TusRecetasMed Consultorio + WhatsApp', 'Plan Consultorio con avisos automáticos por WhatsApp', 69500),
  ('clinica_wa', 'TusRecetasMed Clínica + WhatsApp', 'Plan Clínica con avisos automáticos por WhatsApp', 142300),
  ('odonto_pro_wa', 'TusRecetasMed Odontólogo + WhatsApp', 'Plan Odontólogo con avisos automáticos por WhatsApp', 36400),
  ('odonto_centro_wa', 'TusRecetasMed Consultorio odontológico + WhatsApp', 'Consultorio odontológico con avisos automáticos por WhatsApp', 69500),
  ('odonto_clinica_wa', 'TusRecetasMed Clínica odontológica + WhatsApp', 'Clínica odontológica con avisos automáticos por WhatsApp', 142300)
ON CONFLICT (internal_plan) DO NOTHING;
