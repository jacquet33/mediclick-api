-- Cobro de consultas particulares y comprobante para reintegro de la obra social / prepaga
CREATE TABLE IF NOT EXISTS doctor_datos_fiscales (
  doctor_id UUID PRIMARY KEY REFERENCES doctors(id) ON DELETE CASCADE,
  cuit VARCHAR(13),
  condicion_iva VARCHAR(30) NOT NULL DEFAULT 'monotributo',   -- monotributo | responsable_inscripto | exento
  razon_social VARCHAR(200),
  domicilio VARCHAR(300),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cobros_consulta (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
  numero INT NOT NULL,                          -- correlativo por médico
  fecha DATE NOT NULL,
  prestacion VARCHAR(200) NOT NULL DEFAULT 'Consulta médica',
  codigo_prestacion VARCHAR(30),                -- nomenclador (ej. 42.01.01)
  diagnostico VARCHAR(300),
  importe NUMERIC(12,2) NOT NULL,
  medio_pago VARCHAR(30) NOT NULL DEFAULT 'efectivo',
  obra_social VARCHAR(200),
  nro_afiliado VARCHAR(60),
  factura_numero VARCHAR(40),                   -- Factura C emitida en ARCA (opcional)
  factura_cae VARCHAR(20),
  anulado_at TIMESTAMPTZ,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (doctor_id, numero)
);
CREATE INDEX IF NOT EXISTS idx_cobros_doc ON cobros_consulta (doctor_id, fecha DESC);
CREATE INDEX IF NOT EXISTS idx_cobros_pac ON cobros_consulta (patient_id);
