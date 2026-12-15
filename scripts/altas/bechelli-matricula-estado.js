// Diagnóstico (solo lectura): estado de la verificación de matrícula de la Dra. Bechelli. Sin datos personales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const d = (await db.query(`SELECT license_status s, license_type t, medical_license_province prov, (medical_license ~ '12846') mat_ok,
      dni IS NOT NULL dni, dni_document IS NOT NULL dni_f, dni_document_back IS NOT NULL dni_d, license_document IS NOT NULL cred,
      refeps_data IS NOT NULL refeps, license_requested_at req, en_directorio dir, avatar_url IS NOT NULL foto
      FROM doctors WHERE last_name ILIKE '%bechelli%' AND cuenta_eliminada_at IS NULL ORDER BY created_at DESC LIMIT 1`)).rows[0];
  console.log('ALTA ' + (d ? Object.entries(d).map(([k, v]) => `${k}=${v instanceof Date ? v.toISOString().slice(0, 16) : v}`).join(' ') : 'no hay cuenta'));
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
