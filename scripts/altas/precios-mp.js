// Diagnóstico: cotización del dólar guardada y precio en pesos de los planes en Mercado Pago.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const c = (await db.query(`SELECT fecha::text, venta FROM cotizacion_dolar ORDER BY fecha DESC LIMIT 1`).catch(() => ({ rows: [] }))).rows[0];
  const p = (await db.query(`SELECT internal_plan, amount FROM mp_plans ORDER BY amount`)).rows;
  console.log(`ALTA dólar: ${c ? c.fecha + ' $' + c.venta : 'sin dato todavía'} · planes MP: ${p.map((x) => `${x.internal_plan}=$${x.amount}`).join(' ')}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
