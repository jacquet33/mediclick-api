-- Planes de odontología (precio propio; el monto en pesos lo actualiza la cotización del dólar)
INSERT INTO mp_plans (internal_plan, name, description, amount) VALUES
  ('odonto_pro', 'TusRecetasMed Odontólogo', 'Un odontólogo: odontograma, presupuestos, turnos online, recetas y avisos por WhatsApp', 24800),
  ('odonto_centro', 'TusRecetasMed Consultorio odontológico', 'Hasta 3 odontólogos + secretarías', 41400),
  ('odonto_clinica', 'TusRecetasMed Clínica odontológica', 'Hasta 10 profesionales + secretarías', 57900)
ON CONFLICT (internal_plan) DO NOTHING;
