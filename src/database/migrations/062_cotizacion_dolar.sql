-- Precios de los planes en dólares, cobrados en pesos al dólar oficial (BNA, venta) del día
CREATE TABLE IF NOT EXISTS cotizacion_dolar (
  fecha DATE PRIMARY KEY,
  venta NUMERIC(12,2) NOT NULL,
  fuente VARCHAR(60) NOT NULL DEFAULT 'dolarapi.com (oficial)',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
