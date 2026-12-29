// SOLO LECTURA. Zona horaria y datos incompletos: solo cantidades.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const v = async (t, q) => { try { await db.query('SAVEPOINT s'); console.log(`ALTA ${t}=${(await db.query(q)).rows[0].n}`); } catch (e) { await db.query('ROLLBACK TO s'); console.log(`ALTA ${t}=no_aplica`); } };
  console.log(`ALTA proceso_tz=${process.env.TZ || '-'} real=${Intl.DateTimeFormat().resolvedOptions().timeZone} ROL=${process.env.ROL || '-'}`);
  await v('base_tz', `SELECT current_setting('timezone') n`);
  for (const c of ['dni', 'date_of_birth', 'phone', 'insurance_provider', 'last_name', 'gender', 'email']) await v('pacientes_sin_' + c, `SELECT count(*)::int n FROM patients WHERE ${c} IS NULL OR trim(${c}::text) = ''`);
  await v('texto_null_en_pacientes', `SELECT count(*)::int n FROM patients WHERE lower(concat_ws('|', first_name, last_name, dni, phone, email, insurance_provider, insurance_number)) ~ '(^|\\|)(null|undefined|nan|none)(\\||$)'`);
  await v('nacimiento_imposible', `SELECT count(*)::int n FROM patients WHERE date_of_birth > current_date OR date_of_birth < '1900-01-01'`);
  await v('historia_fecha_futura', `SELECT count(*)::int n FROM medical_records WHERE date::date > (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`);
  await v('historia_fecha_distinta_al_dia', `SELECT count(*)::int n FROM medical_records WHERE abs(date::date - (created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date) = 1`);
  await v('turno_termina_antes_de_empezar', `SELECT count(*)::int n FROM appointments WHERE end_time <= start_time`);
  await v('texto_null_en_historias', `SELECT count(*)::int n FROM medical_records WHERE lower(trim(concat_ws('|', chief_complaint, diagnosis, instructions, findings))) ~ '(^|\\|)(null|undefined|nan)(\\||$)'`);
  await db.query('ROLLBACK'); await db.end();
})().catch(() => { console.log('ALTA error de consulta'); process.exit(1); });
