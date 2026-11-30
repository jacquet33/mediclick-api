-- Seguimiento post-consulta por WhatsApp: resumen, seguimiento a los X días, aviso de control y pedido de reseña

CREATE TABLE IF NOT EXISTS consulta_seguimientos (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  appointment_id UUID UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  telefono VARCHAR(30),
  token VARCHAR(64) NOT NULL UNIQUE,            -- link del resumen (se abre confirmando parte del DNI)
  lo_que_vimos TEXT,
  indicaciones TEXT,
  control_fecha DATE,                           -- próximo control indicado por el médico
  -- Resumen del mismo día
  resumen_pendiente BOOLEAN NOT NULL DEFAULT false,
  resumen_enviado_at TIMESTAMPTZ,
  resumen_wamid VARCHAR(200),
  resumen_error TEXT,
  resumen_intentos INT NOT NULL DEFAULT 0,
  visto_at TIMESTAMPTZ,
  vistas INT NOT NULL DEFAULT 0,
  accesos_fallidos INT NOT NULL DEFAULT 0,
  -- Seguimiento a los X días
  seguimiento_at TIMESTAMPTZ,
  seguimiento_enviado_at TIMESTAMPTZ,
  seguimiento_error TEXT,
  seguimiento_respuesta VARCHAR(10),            -- mejor | igual | peor | otro
  seguimiento_comentario TEXT,
  seguimiento_respondido_at TIMESTAMPTZ,
  seguimiento_revisado_at TIMESTAMPTZ,          -- el consultorio ya lo vio / contactó
  -- Aviso de control
  control_aviso_at TIMESTAMPTZ,
  control_avisado_at TIMESTAMPTZ,
  control_error TEXT,
  control_omitido VARCHAR(40),                  -- ya_tenia_turno | sin_whatsapp | ...
  control_reservado_at TIMESTAMPTZ,             -- reservó un turno después del aviso
  control_appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
  -- Reseña
  resena_pedida_at TIMESTAMPTZ,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cs_doctor ON consulta_seguimientos (doctor_id, created_at);
CREATE INDEX IF NOT EXISTS idx_cs_seguimiento ON consulta_seguimientos (seguimiento_at) WHERE seguimiento_enviado_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_cs_control ON consulta_seguimientos (control_aviso_at) WHERE control_avisado_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_cs_tel ON consulta_seguimientos (right(regexp_replace(COALESCE(telefono, ''), '\D', '', 'g'), 10));

-- Consentimiento del paciente (Ley 25.326: datos de salud)
ALTER TABLE patients ADD COLUMN IF NOT EXISTS wa_seguimiento_consent_at TIMESTAMPTZ;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS wa_seguimiento_consent_origen VARCHAR(20);  -- reserva | consultorio

-- Configuración por médico
ALTER TABLE doctor_reminder_settings ADD COLUMN IF NOT EXISTS seguimiento_activo BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE doctor_reminder_settings ADD COLUMN IF NOT EXISTS seguimiento_dias INT NOT NULL DEFAULT 7;
ALTER TABLE doctor_reminder_settings ADD COLUMN IF NOT EXISTS control_aviso_dias INT NOT NULL DEFAULT 14;
ALTER TABLE doctor_reminder_settings ADD COLUMN IF NOT EXISTS resena_url TEXT;
