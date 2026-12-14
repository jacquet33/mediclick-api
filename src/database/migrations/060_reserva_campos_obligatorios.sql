-- Campos que cada médico exige en su página de reservas, además de nombre, apellido, celular y cobertura.
-- Valores posibles: dni, dob, reason, insurance_number, email
ALTER TABLE booking_settings ADD COLUMN IF NOT EXISTS campos_obligatorios TEXT[] NOT NULL DEFAULT '{}';
