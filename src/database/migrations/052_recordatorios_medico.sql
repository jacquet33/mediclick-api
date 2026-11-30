-- Recordatorios para el médico: "avisame en un mes si este paciente no volvió"
CREATE TABLE IF NOT EXISTS recordatorios_medico (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
  nota TEXT,
  avisar_at TIMESTAMPTZ NOT NULL,
  condicion VARCHAR(20) NOT NULL DEFAULT 'siempre',   -- siempre | si_no_volvio
  estado VARCHAR(20) NOT NULL DEFAULT 'pendiente',     -- pendiente | avisado | resuelto | cancelado
  resuelto_motivo VARCHAR(40),                         -- volvio_turno | escribio | hecho
  avisado_at TIMESTAMPTZ,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_recmed_pend ON recordatorios_medico (avisar_at) WHERE estado = 'pendiente';
CREATE INDEX IF NOT EXISTS idx_recmed_doc ON recordatorios_medico (doctor_id, estado);
CREATE INDEX IF NOT EXISTS idx_recmed_pac ON recordatorios_medico (patient_id);
