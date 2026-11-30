-- Factura C (ARCA WSFE) por cada pago aprobado de un plan
CREATE TABLE IF NOT EXISTS arca_ta (
  servicio VARCHAR(30) PRIMARY KEY,
  token TEXT NOT NULL,
  sign TEXT NOT NULL,
  expira TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS facturas_plataforma (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  mp_payment_id VARCHAR(100) UNIQUE,
  concepto VARCHAR(200) NOT NULL,
  importe NUMERIC(12,2) NOT NULL,
  fecha_pago DATE NOT NULL,
  periodo_desde DATE NOT NULL,
  periodo_hasta DATE NOT NULL,
  receptor_doc_tipo INT,          -- 80 CUIT · 96 DNI · 99 consumidor final sin identificar
  receptor_doc_nro VARCHAR(20),
  receptor_nombre VARCHAR(200),
  receptor_cond_iva INT,          -- 1 RI · 4 exento · 5 consumidor final · 6 monotributo
  estado VARCHAR(20) NOT NULL DEFAULT 'pendiente',   -- pendiente | emitida | error
  punto_venta INT,
  numero BIGINT,
  cae VARCHAR(20),
  cae_vto DATE,
  fecha_cbte DATE,
  intentos INT NOT NULL DEFAULT 0,
  ultimo_error TEXT,
  enviada_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fact_doc ON facturas_plataforma (doctor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fact_pend ON facturas_plataforma (estado) WHERE estado <> 'emitida';
