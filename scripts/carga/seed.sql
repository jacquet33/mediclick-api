-- Datos ficticios para la prueba de carga (SOLO entorno de fiscalización): 25 consultorios, cada uno con
-- su médico, 300 pacientes, turnos de 60 días atrás a 14 adelante (20 por día hábil) e historias clínicas.
-- Idempotente: si ya existen, no hace nada. Emails en @carga.invalid (dominio reservado: no se envía nada).
DO $$
DECLARE
  n INT; org UUID; doc UUID; od UUID;
  nombres TEXT[] := ARRAY['Ana','Luis','María','Juan','Sofía','Pedro','Lucía','Carlos','Valentina','Martín','Camila','Diego','Julieta','Pablo','Florencia','Matías','Agustina','Nicolás','Rocío','Tomás'];
  apellidos TEXT[] := ARRAY['Gómez','Fernández','López','Díaz','Martínez','Pérez','García','Sánchez','Romero','Sosa','Torres','Álvarez','Ruiz','Ramírez','Flores','Benítez','Acosta','Medina','Herrera','Suárez'];
  coberturas TEXT[] := ARRAY['OSDE','Swiss Medical','IOSPER','PAMI','Galeno','Medifé',NULL];
  esp TEXT[] := ARRAY['Clínica médica','Pediatría','Cardiología','Ginecología','Traumatología','Dermatología','Odontología','Psicología','Nutrición','Kinesiología'];
BEGIN
  IF EXISTS (SELECT 1 FROM organizations WHERE name = 'Consultorio Carga 01') THEN
    RAISE NOTICE 'Datos de carga ya cargados';
    RETURN;
  END IF;
  FOR n IN 1..25 LOOP
    INSERT INTO organizations (name, type, address, city, province, phone)
      VALUES ('Consultorio Carga ' || lpad(n::text, 2, '0'), 'consultorio', 'Calle Ficticia ' || (100 + n), 'Colón', 'Entre Ríos', '3447000000')
      RETURNING id INTO org;
    INSERT INTO doctors (email, password_hash, first_name, last_name, dni, medical_license, license_type, medical_license_province, refeps_code, specialty,
                         license_status, license_verified_at, en_directorio, clave_segura)
      VALUES ('medico-' || lpad(n::text, 2, '0') || '@carga.invalid', 'sin-clave-carga', nombres[1 + (n % 20)], 'Carga' || lpad(n::text, 2, '0'),
              (91000000 + n)::text, 'CARGA-' || (9000 + n), 'MP', 'Entre Ríos', (91000000 + n)::text, esp[1 + (n % 10)],
              'verified', now(), false, true)
      RETURNING id INTO doc;
    INSERT INTO organization_doctors (organization_id, doctor_id, role, is_owner) VALUES (org, doc, 'owner', true) RETURNING id INTO od;
    INSERT INTO subscriptions (doctor_id, plan, status, store, store_product_id, current_period_start, current_period_end)
      VALUES (doc, 'pro', 'active', 'manual', 'pro', now(), now() + interval '1 year');

    -- 300 pacientes
    INSERT INTO patients (organization_id, first_name, last_name, dni, gender, date_of_birth, phone, insurance_provider, insurance_plan, insurance_number)
    SELECT org, nombres[1 + ((i * 7 + n) % 20)], apellidos[1 + ((i * 3 + n) % 20)], (92000000 + n * 1000 + i)::text,
           (CASE WHEN i % 2 = 0 THEN 'female' ELSE 'male' END)::gender_type,
           date '1940-01-01' + ((i * 97 + n * 13) % 27000), '3447' || lpad((n * 1000 + i)::text, 6, '0'),
           coberturas[1 + (i % 7)], CASE WHEN i % 7 < 6 THEN 'General' END, CASE WHEN i % 7 < 6 THEN lpad((n * 1000 + i)::text, 11, '0') END
      FROM generate_series(1, 300) i;

    -- Turnos: 20 por día hábil, de 8:00 a 14:40 cada 20 minutos
    INSERT INTO appointments (organization_id, org_doctor_id, patient_id, date, start_time, end_time, status, is_first_visit, created_by_type)
    SELECT org, od, p.id, d::date, (time '08:00' + (s * interval '20 minutes'))::time, (time '08:20' + (s * interval '20 minutes'))::time,
           (CASE WHEN d::date < current_date THEN (CASE WHEN (s + extract(doy FROM d)::int) % 10 = 0 THEN 'no_show' ELSE 'completed' END)
                 WHEN d::date = current_date THEN (CASE WHEN s % 3 = 0 THEN 'confirmed' ELSE 'pending' END)
                 ELSE 'pending' END)::appointment_status,
           s % 5 = 0, CASE WHEN s % 4 = 0 THEN 'patient' ELSE 'secretary' END
      FROM generate_series(current_date - 60, current_date + 14, interval '1 day') d
      CROSS JOIN generate_series(0, 19) s
      JOIN LATERAL (SELECT id FROM patients WHERE organization_id = org ORDER BY dni OFFSET ((extract(doy FROM d)::int * 20 + s) % 300) LIMIT 1) p ON true
     WHERE extract(isodow FROM d) < 6;

    -- Historia clínica de cada consulta atendida
    INSERT INTO medical_records (patient_id, doctor_id, organization_id, appointment_id, date, chief_complaint, diagnosis)
    SELECT a.patient_id, doc, org, a.id, a.date + a.start_time,
           (ARRAY['Control','Dolor de garganta','Cefalea','Lumbalgia','Tos','Control de presión','Fiebre','Dolor abdominal'])[1 + (abs(hashtext(a.id::text)) % 8)],
           (ARRAY['Control de salud','Faringitis aguda','Cefalea tensional','Lumbalgia mecánica','Bronquitis aguda','Hipertensión esencial','Síndrome febril','Gastritis'])[1 + (abs(hashtext(a.id::text)) % 8)]
      FROM appointments a WHERE a.org_doctor_id = od AND a.status = 'completed';
  END LOOP;
END $$;
ANALYZE organizations; ANALYZE doctors; ANALYZE patients; ANALYZE appointments; ANALYZE medical_records;
SELECT 'CARGA datos consultorios=' || (SELECT count(*) FROM organizations WHERE name LIKE 'Consultorio Carga %')
    || ' pacientes=' || (SELECT count(*) FROM patients p JOIN organizations o ON o.id = p.organization_id WHERE o.name LIKE 'Consultorio Carga %')
    || ' turnos=' || (SELECT count(*) FROM appointments a JOIN organizations o ON o.id = a.organization_id WHERE o.name LIKE 'Consultorio Carga %')
    || ' historias=' || (SELECT count(*) FROM medical_records m JOIN organizations o ON o.id = m.organization_id WHERE o.name LIKE 'Consultorio Carga %');
