-- La base rechaza cualquier dato que cruce pacientes o consultorios, aunque el código tenga un error.
-- No modifica ni borra filas.

-- 1. Un registro siempre pertenece al mismo consultorio que su paciente
CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_id_org ON patients (id, organization_id);
-- 2. La consulta y el resumen de un turno son del paciente de ese turno
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_id_patient ON appointments (id, patient_id);

DO $$
DECLARE t TEXT; c RECORD;
BEGIN
  FOREACH t IN ARRAY ARRAY['medical_records','appointments','prescriptions','patient_documents','consulta_seguimientos'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_paciente_consultorio_fk') THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (patient_id, organization_id) REFERENCES patients (id, organization_id) NOT VALID', t, t || '_paciente_consultorio_fk');
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['medical_records','consulta_seguimientos'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_turno_paciente_fk') THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (appointment_id, patient_id) REFERENCES appointments (id, patient_id) NOT VALID', t, t || '_turno_paciente_fk');
    END IF;
  END LOOP;

  -- 3. Nada arrastra el borrado de una historia clínica: antes, borrar la ficha borraba sus consultas
  FOR c IN SELECT conname, conrelid::regclass::text AS tabla, confrelid::regclass::text AS destino, a.attname AS col
             FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
            WHERE k.contype = 'f' AND k.confdeltype = 'c' AND array_length(k.conkey, 1) = 1
              AND (k.conrelid::regclass::text, k.confrelid::regclass::text) IN (('medical_records','patients'),('patients','organizations'),('consulta_seguimientos','patients'),('consulta_seguimientos','doctors'))
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tabla, c.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %s(id) ON DELETE RESTRICT', c.tabla, c.conname, c.col, c.destino);
  END LOOP;

  -- Se controlan también las filas viejas; si alguna no cumpliera, el candado queda igual para las nuevas
  FOR c IN SELECT conname, conrelid::regclass::text AS tabla FROM pg_constraint WHERE NOT convalidated AND (conname LIKE '%_paciente_consultorio_fk' OR conname LIKE '%_turno_paciente_fk') LOOP
    BEGIN EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', c.tabla, c.conname);
    EXCEPTION WHEN foreign_key_violation THEN RAISE NOTICE 'Pendiente de validar: %', c.conname; END;
  END LOOP;
END $$;
