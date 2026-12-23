-- Odontología: odontograma por paciente y prestaciones (plan de tratamiento / presupuesto / realizadas)
CREATE TABLE IF NOT EXISTS odontogramas (
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  piezas JSONB NOT NULL DEFAULT '{}',          -- {"16": {"estado":"caries","caras":["O","M"]}, ...}
  denticion VARCHAR(10) NOT NULL DEFAULT 'adulto', -- adulto | temporal | mixta
  notas TEXT,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (patient_id, organization_id)
);

CREATE TABLE IF NOT EXISTS odontograma_historial (
  id BIGSERIAL PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL,
  piezas JSONB NOT NULL,
  medical_record_id UUID REFERENCES medical_records(id) ON DELETE SET NULL,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_odontograma_hist ON odontograma_historial(patient_id, created_at DESC);

CREATE TABLE IF NOT EXISTS prestaciones_odonto (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  doctor_id UUID REFERENCES doctors(id),
  medical_record_id UUID REFERENCES medical_records(id) ON DELETE SET NULL,
  pieza VARCHAR(4),
  caras VARCHAR(10),
  prestacion TEXT NOT NULL,
  codigo VARCHAR(20),
  precio NUMERIC(12,2),
  estado VARCHAR(15) NOT NULL DEFAULT 'pendiente', -- pendiente | realizada | cancelada
  realizada_at TIMESTAMPTZ,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_prest_odonto_pac ON prestaciones_odonto(patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_prest_odonto_org ON prestaciones_odonto(organization_id, estado);
