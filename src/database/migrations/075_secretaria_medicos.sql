-- Policonsultorios: qué médicos maneja cada secretaria. NULL = todos (como hasta ahora).
-- Es una lista propia y no una tabla aparte a propósito: si un médico se va, la secretaria nunca pasa a ver "todos".
ALTER TABLE organization_members ADD COLUMN IF NOT EXISTS medicos_asignados UUID[];
-- El médico eligió que no salga ningún aviso de turno solo: los envía la secretaria a mano
ALTER TABLE doctor_reminder_settings ADD COLUMN IF NOT EXISTS wa_sin_automaticos BOOLEAN NOT NULL DEFAULT false;
