-- Búsqueda de pacientes por nombre y apellido juntos, en cualquier orden y sin importar tildes
CREATE OR REPLACE FUNCTION texto_busqueda(t TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE AS
  $f$ SELECT translate(lower(COALESCE(t, '')), 'áéíóúüàèìòùâêîôû', 'aeiouuaeiouaeiou') $f$;
CREATE INDEX IF NOT EXISTS idx_patients_busqueda ON patients USING gin
  (texto_busqueda(COALESCE(last_name, '') || ' ' || COALESCE(first_name, '') || ' ' || COALESCE(dni, '')) gin_trgm_ops);
-- Sugerencias: últimas consultas de cada médico
CREATE INDEX IF NOT EXISTS idx_records_doctor_fecha ON medical_records (doctor_id, created_at DESC);
-- Una consulta citada desde una receta o un documento es siempre del mismo paciente
CREATE UNIQUE INDEX IF NOT EXISTS uq_records_id_patient ON medical_records (id, patient_id);
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['prescriptions','patient_documents'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_consulta_paciente_fk') THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (medical_record_id, patient_id) REFERENCES medical_records (id, patient_id) NOT VALID', t, t || '_consulta_paciente_fk');
    END IF;
  END LOOP;
END $$;
-- Repetían el índice único del código de verificación
DROP INDEX IF EXISTS idx_rx_verification;
DROP INDEX IF EXISTS idx_prescriptions_verification_code;
