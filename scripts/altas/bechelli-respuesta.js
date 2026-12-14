// Respuesta automática de WhatsApp de la Dra. Bechelli: su saludo + (lo agrega el sistema) el link para reservar.
const { Pool } = require('pg');
const TEXTO = '¡Hola! Gracias por escribir 😊 Soy la Dra. Antonella Bechelli, médica clínica. Atiendo los martes de 8 a 14 hs en Ameghino 131 (CODMED), Consultorio 4, Concepción del Uruguay. Atiendo todas las obras sociales.\n\nReservá tu turno online en 1 minuto 👇';
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const d = (await db.query(`SELECT id FROM doctors WHERE last_name ILIKE '%bechelli%' AND cuenta_eliminada_at IS NULL ORDER BY created_at DESC LIMIT 1`)).rows[0];
  if (!d) { console.log('ALTA no hay cuenta'); return db.end(); }
  await db.query(`INSERT INTO doctor_reminder_settings (doctor_id, wa_respuestas_auto, wa_respuesta_texto) VALUES ($1, true, $2)
                  ON CONFLICT (doctor_id) DO UPDATE SET wa_respuestas_auto = true, wa_respuesta_texto = EXCLUDED.wa_respuesta_texto, updated_at = now()`, [d.id, TEXTO]);
  await db.query(`UPDATE organizations o SET address = 'Ameghino 131 (CODMED), Consultorio 4' FROM organization_doctors od WHERE od.organization_id = o.id AND od.doctor_id = $1 AND o.address ILIKE '%Ameghino%'`, [d.id]);
  console.log('ALTA respuesta automática cargada (saludo + link de reservas)');
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
