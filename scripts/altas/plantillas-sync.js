// Crea en Meta las plantillas que falten en las cuentas de WhatsApp conectadas (lo mismo que hace el worker al arrancar).
// Imprime solo nombres y estados, sin datos de médicos.
const { Pool } = require('pg');
(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const db = { query: (q, p) => pool.query(q, p), queryMany: async (q, p) => (await pool.query(q, p)).rows, queryOne: async (q, p) => (await pool.query(q, p)).rows[0] || null };
  const { WhatsappAccountService } = require('/app/dist/modules/reminders/whatsapp-account.service');
  const svc = new WhatsappAccountService(db, { get: (k) => process.env[k] });
  await svc.sincronizarPlantillas();
  const r = await pool.query(`SELECT templates FROM doctor_whatsapp_accounts`);
  for (const x of r.rows) console.log('ALTA plantillas: ' + Object.entries(x.templates || {}).filter(([k]) => /resumen/.test(k)).map(([k, v]) => `${k}=${String(v).slice(0, 60)}`).join(' '));
  await pool.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
