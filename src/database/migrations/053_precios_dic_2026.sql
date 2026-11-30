-- Precios nuevos: Profesional $12.999 (1 médico), Consultorio $21.000 (hasta 3 médicos), Clínica $60.000 (hasta 10 profesionales)
INSERT INTO mp_plans (internal_plan, name, description, amount, currency) VALUES
  ('pro', 'TusRecetasMed Profesional', '1 médico con todo incluido · 1.000 avisos automáticos por WhatsApp al mes', 12999, 'ARS'),
  ('centro', 'TusRecetasMed Consultorio', 'Hasta 3 médicos · 3.000 avisos automáticos por WhatsApp al mes', 21000, 'ARS'),
  ('clinica', 'TusRecetasMed Clínica', 'Hasta 10 profesionales · avisos automáticos por WhatsApp ilimitados', 60000, 'ARS')
ON CONFLICT (internal_plan) DO UPDATE SET
  name = EXCLUDED.name, description = EXCLUDED.description, amount = EXCLUDED.amount,
  currency = EXCLUDED.currency, is_active = true, updated_at = now();
