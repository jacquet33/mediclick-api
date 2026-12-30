// SOLO LECTURA. Control después de publicar: cantidades y estado general. Sin datos personales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const n = async (q) => (await db.query(q)).rows[0].n;
  for (const t of ['patients', 'appointments', 'medical_records', 'historia_borradores']) console.log(`ALTA filas_${t}=${await n(`SELECT count(*)::int n FROM ${t}`)}`);
  console.log(`ALTA borradores_abiertos=${await n(`SELECT count(*)::int n FROM historia_borradores WHERE cerrado_at IS NULL`)}`);
  console.log(`ALTA recetas=${await n(`SELECT coalesce((SELECT value::text FROM platform_settings WHERE key='servicio_recetas'),'apagado') n`)}`);
  console.log(`ALTA columna_secretaria=${await n(`SELECT count(*)::int n FROM information_schema.columns WHERE column_name IN ('medicos_asignados','wa_sin_automaticos')`)}`);
  await db.query('ROLLBACK'); await db.end();
  for (const h of ['mediclick-api', 'mediclick-api-2']) { const r = await fetch(`http://${h}:${process.env.PORT || 3000}/listo`).catch((e) => ({ status: 'sin_respuesta' })); console.log(`ALTA ${h}=${r.status}`); }
  const u = 'https://tusrecetasmed.com';
  for (const p of ['/portal', '/js/clinica.js', '/api/v1/medical-records/borradores']) { const r = await fetch(u + p).catch(() => null); const t = r ? await r.text() : ''; console.log(`ALTA web ${p}=${r ? r.status : 'error'} nueva=${/borrPac|renderBorradores/.test(t)}`); }
})().catch((e) => { console.log('ALTA error de consulta ' + (e.code || '')); process.exit(1); });
