-- Consultas a medio escribir: se guardan solas para completarlas después.
-- No son historia clínica: no salen en la ficha, el PDF ni los informes, y solo las ve quien las escribe.
-- El contenido va cifrado; al terminar o descartar se vacía y queda la fila cerrada, para que un guardado demorado no la reviva.
CREATE TABLE IF NOT EXISTS historia_borradores (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE RESTRICT,
  patient_id UUID NOT NULL,
  appointment_id UUID,
  datos_cifrados TEXT,
  rev INT NOT NULL DEFAULT 1,
  sesion VARCHAR(64) NOT NULL,
  n INT NOT NULL DEFAULT 0,  -- orden de guardado dentro de la misma pantalla
  record_id UUID REFERENCES medical_records(id) ON DELETE SET NULL,
  cerrado_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT historia_borradores_paciente_consultorio_fk FOREIGN KEY (patient_id, organization_id) REFERENCES patients (id, organization_id),
  CONSTRAINT historia_borradores_turno_paciente_fk FOREIGN KEY (appointment_id, patient_id) REFERENCES appointments (id, patient_id)
);
CREATE INDEX IF NOT EXISTS idx_historia_borradores_abiertos ON historia_borradores (doctor_id, organization_id, created_at) WHERE cerrado_at IS NULL;
