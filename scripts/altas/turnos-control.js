// SOLO LECTURA. Control después de publicar: cantidades y zona horaria de la aplicación. Sin datos personales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: '-c timezone=America/Argentina/Buenos_Aires' });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const q = async (s) => (await db.query(s)).rows[0].n;
  for (const t of ['doctors', 'patients', 'appointments', 'medical_records', 'patient_documents', 'prescriptions']) console.log(`ALTA filas_${t}=${await q(`SELECT count(*)::int n FROM ${t}`)}`);
  console.log(`ALTA turnos_por_venir=${await q(`SELECT count(*)::int n FROM appointments WHERE date >= CURRENT_DATE AND status IN ('confirmed','pending')`)}`);
  console.log(`ALTA historias_con_dia_corrido=${await q(`SELECT count(*)::int n FROM medical_records WHERE date::date <> created_at::date`)}`);
  const f = require('/app/dist/common/fecha'); console.log(`ALTA hoy_app=${f.hoyAR()} hoy_base=${await q(`SELECT to_char(CURRENT_DATE,'YYYY-MM-DD') n`)}`);
  await db.query('ROLLBACK'); await db.end();
})().catch(() => { console.log('ALTA error de consulta'); process.exit(1); });
