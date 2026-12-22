-- Token de solo lectura para el widget de la app (pantalla de inicio del iPhone/iPad).
-- Se guarda solo el hash; da acceso únicamente al resumen de la agenda del día.
CREATE TABLE IF NOT EXISTS widget_tokens (
  user_id UUID PRIMARY KEY,
  user_type TEXT NOT NULL,
  organization_id UUID NOT NULL,
  org_role TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);
