-- Estudios que carga la secretaria antes de la consulta: a qué turno corresponden y cuándo los abrió el médico
ALTER TABLE patient_documents ADD COLUMN IF NOT EXISTS appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL;
ALTER TABLE patient_documents ADD COLUMN IF NOT EXISTS seen_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_patient_docs_sin_abrir ON patient_documents (organization_id, appointment_id)
  WHERE uploaded_by_type = 'staff' AND seen_at IS NULL AND deleted_at IS NULL;
