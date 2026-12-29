import { sqlBloqueada, motivoBloqueo } from '../../common/matricula';
import { Injectable, Logger, ForbiddenException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AvisosAdminService } from '../../common/avisos-admin.service';
import { DatabaseService } from '../../database/database.service';

export type PlanId = 'gratis' | 'profesional' | 'consultorio' | 'clinica';

/**
 * Planes publicados en tusrecetasmed.com/para-medicos. waAutoMes = avisos automáticos de WhatsApp
 * (confirmación + recordatorio) por mes; -1 = sin límite. En Consultorio y Clínica el cupo es de todo el equipo.
 */
/** Promo: 6 meses del plan Profesional pagando todo junto (un solo pago por Mercado Pago) */
/** Dic 2026: la promo dejó de ofrecerse (un solo precio: US$ 12). Se mantiene solo para acreditar pagos ya iniciados. */
export const PROMO_SEMESTRAL = { usd: 60, meses: 6, plan: 'profesional' as const, vigente: false };

export const PLANES: Record<PlanId, { nombre: string; precio: number; usd?: number; waAutoMes: number; profesionales: number; mpPlan?: string }> = {
  // 'gratis' = prueba vencida sin plan pago: se consulta todo, pero no se emiten recetas ni avisos automáticos
  gratis: { nombre: 'Sin plan', precio: 0, waAutoMes: 0, profesionales: 1 },
  profesional: { nombre: 'Profesional', precio: 16000, waAutoMes: 1000, profesionales: 1, mpPlan: 'pro' },
  consultorio: { nombre: 'Consultorio', precio: 38000, waAutoMes: 3000, profesionales: 3, mpPlan: 'centro' },
  clinica: { nombre: 'Clínica', precio: 86000, waAutoMes: -1, profesionales: 10, mpPlan: 'clinica' },
};
/** Planes de odontología: mismos cupos que los de médicos, con nombre y precio propios (producto de Mercado Pago aparte) */
/** Profesional extra (más de los incluidos en Clínica): se acuerda y se cobra aparte */
export const PROFESIONAL_EXTRA_USD = 8;
/** Dic 2026: precios fijos en pesos */
export const PROFESIONAL_EXTRA_ARS = 11000;
/** Adicional: avisos automáticos por WhatsApp (confirmación, recordatorio, resumen, seguimiento). Producto de MP con sufijo _wa */
export const ADICIONAL_WA_USD = 7;
export const ADICIONAL_WA_ARS = 10000;

/**
 * Promo (dic 2026), para suscripciones nuevas: 15% de descuento durante el verano y 15% los primeros 6 meses.
 * Se suman: 30% los meses que caen en verano dentro de los primeros 6; después 15% hasta cumplir 6 meses; luego precio de lista.
 */
export const PROMO = { pctVerano: 15, pctPrimeros: 15, meses: 6, veranoHasta: '2027-03-20' };
const VERANO_FIN = new Date('2027-03-21T03:00:00Z'); // fin del 20/03/2027 en Argentina
export function descuentoPct(inicio: Date | null, cuando = new Date()): number {
  if (!inicio) return 0;
  const finPrimeros = new Date(inicio); finPrimeros.setMonth(finPrimeros.getMonth() + PROMO.meses);
  return (cuando < VERANO_FIN && inicio < VERANO_FIN ? PROMO.pctVerano : 0) + (cuando < finPrimeros ? PROMO.pctPrimeros : 0);
}
/** Redondeo a $100 */
export const conDescuento = (precio: number, pct: number) => Math.round((precio * (100 - pct)) / 100 / 100) * 100;
/** ¿Se puede entrar hoy a la promo? (las altas nuevas hasta el fin del verano) */
export const promoAbierta = (cuando = new Date()) => cuando < VERANO_FIN;
export const conWa = (producto?: string | null) => /_wa$/.test(String(producto || ''));
export const productoBase = (producto?: string | null) => String(producto || 'pro').replace(/_wa$/, '');
export const PLANES_ODONTO: Record<'profesional' | 'consultorio' | 'clinica', { nombre: string; precio: number; usd?: number; mpPlan: string }> = {
  profesional: { nombre: 'Odontólogo', precio: 16000, mpPlan: 'odonto_pro' },
  consultorio: { nombre: 'Consultorio odontológico', precio: 38000, mpPlan: 'odonto_centro' },
  clinica: { nombre: 'Clínica odontológica', precio: 86000, mpPlan: 'odonto_clinica' },
};
export const esOdontologia = (especialidad?: string | null) => /odont|dentist|ortodon|endodon|periodon|implantolog/i.test(String(especialidad || ''));
const PLAN_POR_PRODUCTO: Record<string, PlanId> = { pro: 'profesional', centro: 'consultorio', centro10: 'clinica', clinica: 'clinica',
  odonto_pro: 'profesional', odonto_centro: 'consultorio', odonto_clinica: 'clinica' };
const COMPARTIDOS = ['centro', 'centro10', 'clinica', 'odonto_centro', 'odonto_clinica'];

/** Tipos de envío que cuentan para el cupo mensual (las respuestas a mensajes del paciente no cuentan) */
const TIPOS_CUPO = ['confirmacion', 'recordatorio', 'resumen', 'seguimiento', 'control'];

/**
 * Plan efectivo de cada médico: lo que pagó por Mercado Pago (o lo que le asignó un administrador),
 * o la prueba gratis (Profesional sin costo hasta doctors.prueba_hasta: 7 días desde el alta;
 * los registrados antes del cambio conservan el lanzamiento hasta el 31/03/2027), o Sin plan.
 */
@Injectable()
export class PlanesService {
  private readonly logger = new Logger(PlanesService.name);
  constructor(private db: DatabaseService, private config: ConfigService, private avisos: AvisosAdminService) {}

  static readonly DIAS_PRUEBA = 7;

  /** Lo que el médico tiene en la cuenta (se lo mostramos antes de confirmar la baja) */
  async resumenCuenta(doctorId: string) {
    const r = await this.db.queryOne<any>(
      `SELECT (SELECT count(*) FROM patients p JOIN organization_doctors od ON od.organization_id = p.organization_id WHERE od.doctor_id = $1)::int AS pacientes,
              (SELECT count(*) FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id
                WHERE od.doctor_id = $1 AND a.date >= current_date AND a.status NOT IN ('cancelled','no_show'))::int AS turnos_futuros,
              (SELECT count(*) FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id
                WHERE od.doctor_id = $1 AND a.created_at > now() - interval '30 days')::int AS turnos_online_mes,
              (SELECT count(*) FROM whatsapp_envios WHERE doctor_id = $1 AND created_at > now() - interval '30 days')::int AS avisos_mes,
              (SELECT to_char(current_period_end,'YYYY-MM-DD') FROM subscriptions WHERE doctor_id = $1 AND store = 'mercadopago'
                  AND status IN ('active','grace_period','billing_retry') ORDER BY created_at DESC LIMIT 1) AS vence`, [doctorId]).catch(() => null);
    return { pacientes: r?.pacientes || 0, turnosFuturos: r?.turnos_futuros || 0, turnosOnlineMes: r?.turnos_online_mes || 0, avisosMes: r?.avisos_mes || 0, vence: r?.vence || null };
  }

  async usoOferta(doctorId: string, oferta: string) {
    return !!(await this.db.queryOne(`SELECT 1 FROM cancelaciones WHERE doctor_id = $1 AND oferta = $2 AND resultado = 'acepto_oferta' AND created_at > now() - interval '1 year'`, [doctorId, oferta]));
  }

  async registrarBaja(doctorId: string, motivo: string, detalle: string, oferta: string | null, resultado: 'cancelo' | 'acepto_oferta') {
    await this.db.query(`INSERT INTO cancelaciones (doctor_id, motivo, detalle, oferta, resultado) VALUES ($1, $2, $3, $4, $5)`,
      [doctorId, motivo, detalle || null, oferta, resultado]);
    if (resultado === 'acepto_oferta') {
      const d = await this.db.queryOne<any>(`SELECT first_name || ' ' || last_name AS n, email, phone FROM doctors WHERE id = $1`, [doctorId]);
      const que = oferta === 'descuento' ? 'aceptó el 50% de descuento del próximo mes' : oferta === 'bajar_plan' ? 'eligió bajar al plan Profesional' : 'pidió que lo ayudemos a configurarlo (contactalo hoy)';
      this.avisos.avisar('baja', `Retenido: ${d?.n || 'un médico'}`, `${d?.n} (${d?.email}${d?.phone ? ' · ' + d.phone : ''}) quiso darse de baja (${motivo}${detalle ? ': ' + detalle : ''}) y ${que}.`);
    }
  }

  /** Plan sin cargo asignado por un administrador (pilotos, cuenta de revisión de las tiendas). */
  async asignarCortesia(adminId: string, email: string, plan: 'profesional' | 'consultorio' | 'clinica', meses: number) {
    const adm = await this.db.queryOne(`SELECT is_platform_admin FROM doctors WHERE id = $1`, [adminId]);
    if (!adm?.is_platform_admin) throw new ForbiddenException('Solo administradores de la plataforma');
    const d = await this.db.queryOne<{ id: string; first_name: string; last_name: string }>(
      `SELECT id, first_name, last_name FROM doctors WHERE lower(email) = lower($1) AND is_active = true`, [String(email || '').trim()]);
    if (!d) throw new BadRequestException('No hay un médico activo con ese email');
    const producto = PLANES[plan]?.mpPlan || 'pro';
    const m = Math.min(Math.max(Math.round(meses || 1), 1), 24);
    await this.db.query(
      `UPDATE subscriptions SET status = 'cancelled', cancelled_at = now() WHERE doctor_id = $1 AND store = 'manual' AND status IN ('active','grace_period')`, [d.id]);
    await this.db.query(
      `INSERT INTO subscriptions (doctor_id, plan, status, store, store_product_id, current_period_start, current_period_end)
       VALUES ($1, 'pro', 'active', 'manual', $2, now(), now() + ($3 || ' months')::interval)`, [d.id, producto, String(m)]);
    await this.db.query(`INSERT INTO audit_logs (doctor_id, action, entity_type, details) VALUES ($1, 'plan_cortesia', 'doctor', $2)`,
      [adminId, JSON.stringify({ doctor: d.id, plan, meses: m })]).catch(() => {});
    return { ok: true, medico: `${d.first_name} ${d.last_name}`.trim(), plan: PLANES[plan].nombre, meses: m };
  }

  async doctoresDeOrganizacion(orgId: string): Promise<string[]> {
    const r = await this.db.queryMany<{ doctor_id: string }>(
      `SELECT doctor_id FROM organization_doctors WHERE organization_id = $1 AND is_active = true`, [orgId]).catch(() => []);
    return r.map((x) => x.doctor_id);
  }

  /** Fin de la prueba gratis del médico (null si no hay dato: se trata como prueba vigente de 7 días). */
  async bloqueoMatricula(doctorId: string): Promise<string | null> {
    const d = await this.db.queryOne<any>(
      `SELECT ${sqlBloqueada('doctors')} AS b, license_status AS s, license_verification_note AS n FROM doctors WHERE id = $1`, [doctorId]);
    return d?.b ? motivoBloqueo(d.s, d.n) : null;
  }

  async pruebaHasta(doctorId: string): Promise<Date> {
    const r = await this.db.queryOne<{ prueba_hasta: string | null; created_at: string }>(
      `SELECT prueba_hasta, created_at FROM doctors WHERE id = $1`, [doctorId]);
    if (r?.prueba_hasta) return new Date(r.prueba_hasta);
    const base = r?.created_at ? new Date(r.created_at) : new Date();
    return new Date(base.getTime() + PlanesService.DIAS_PRUEBA * 86400_000);
  }

  private inicioMes(): string {
    // Mes calendario en hora de Argentina
    const ar = new Date(Date.now() - 3 * 3600_000);
    return `${ar.getUTCFullYear()}-${String(ar.getUTCMonth() + 1).padStart(2, '0')}-01T00:00:00-03:00`;
  }

  /** Avisos automáticos del mes: del médico, o de todo el equipo si el plan es compartido */
  async usoWaMes(doctorIds: string[]): Promise<number> {
    const r = await this.db.queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM whatsapp_envios WHERE doctor_id = ANY($1::uuid[]) AND tipo = ANY($2) AND created_at >= $3`,
      [doctorIds, TIPOS_CUPO, this.inicioMes()],
    );
    return r?.n ?? 0;
  }

  /** Médicos de las organizaciones de este médico (para los planes de equipo) */
  async esOdonto(doctorId: string) {
    return esOdontologia((await this.db.queryOne<any>(`SELECT specialty FROM doctors WHERE id = $1`, [doctorId]).catch(() => null))?.specialty);
  }

  private async equipo(doctorId: string): Promise<string[]> {
    const rows = await this.db.query<{ doctor_id: string }>(
      `SELECT DISTINCT od2.doctor_id FROM organization_doctors od1
         JOIN organization_doctors od2 ON od2.organization_id = od1.organization_id
        WHERE od1.doctor_id = $1`, [doctorId]);
    const ids = rows.rows.map((r: any) => r.doctor_id);
    return ids.length ? ids : [doctorId];
  }

  async estado(doctorId: string) {
    // Suscripción paga vigente (Mercado Pago, tiendas o asignada a mano). Mercado Pago se cobra mes a mes:
    // si pasaron más de 5 días del fin del período sin un pago nuevo, deja de contar.
    // Suscripción propia, o la de Consultorio/Clínica que pagó otro médico del mismo equipo
    const equipo = await this.equipo(doctorId);
    const sub = await this.db.queryOne<any>(
      `SELECT id, doctor_id, status, store, store_product_id, current_period_end, cancelled_at, created_at
         FROM subscriptions
        WHERE plan = 'pro' AND status IN ('active','grace_period','pending','billing_retry')
          AND (doctor_id = $1 OR (doctor_id = ANY($2::uuid[]) AND regexp_replace(store_product_id, '_wa$', '') = ANY($3)))
        ORDER BY (status IN ('active','grace_period')) DESC, (doctor_id = $1) DESC, created_at DESC LIMIT 1`,
      [doctorId, equipo, COMPARTIDOS],
    );
    const vigente = !!sub && ['active', 'grace_period'].includes(sub.status) &&
      (!sub.current_period_end || new Date(sub.current_period_end).getTime() + 5 * 86400_000 > Date.now());
    const pagado: PlanId | null = vigente ? (PLAN_POR_PRODUCTO[productoBase(sub.store_product_id)] || 'profesional') : null;
    const compartido = !!pagado && COMPARTIDOS.includes(productoBase(sub.store_product_id));

    const hasta = await this.pruebaHasta(doctorId);
    const enPrueba = hasta.getTime() > Date.now();
    const plan: PlanId = pagado || (enPrueba ? 'profesional' : 'gratis');
    const origen = pagado ? 'pago' : enPrueba ? 'prueba' : 'vencido';
    const diasPrueba = enPrueba ? Math.ceil((hasta.getTime() - Date.now()) / 86400_000) : 0;
    // Avisos automáticos: incluidos en la prueba y en los planes asignados a mano (pilotos);
    // en los pagos por Mercado Pago, solo si se contrató el adicional de WhatsApp (+US$ 7)
    const conAdicional = !pagado || sub.store !== 'mercadopago' || conWa(sub.store_product_id);
    const limite = conAdicional ? PLANES[plan].waAutoMes : 0;
    const odonto = await this.esOdonto(doctorId);
    const nom = (id: string) => (odonto && (PLANES_ODONTO as any)[id]?.nombre) || (PLANES as any)[id].nombre;
    const usados = await this.usoWaMes(compartido ? await this.equipo(sub.doctor_id) : [doctorId]);
    return {
      plan,
      nombre: nom(plan),
      odontologia: odonto,
      origen,                                   // pago | prueba | vencido
      promoHasta: hasta.toISOString(),          // fin de la prueba gratis
      diasPrueba,
      puedeRecetar: plan !== 'gratis',
      suscripcion: sub ? {
        estado: sub.status,                     // active | pending | billing_retry | grace_period
        medio: sub.store,
        plan: PLAN_POR_PRODUCTO[productoBase(sub.store_product_id)] || 'profesional',
        adicionalWhatsapp: conWa(sub.store_product_id),
        titular: sub.doctor_id === doctorId,
        vence: sub.current_period_end,
        cancelada: !!sub.cancelled_at,
      } : null,
      whatsapp: { usados, limite, restantes: limite < 0 ? null : Math.max(0, limite - usados), compartido, adicional: conAdicional, adicionalUsd: ADICIONAL_WA_USD, adicionalArs: ADICIONAL_WA_ARS },
      planes: Object.entries(PLANES).filter(([id]) => id !== 'gratis').map(([id, p]) => {
        const precio = odonto ? (PLANES_ODONTO as any)[id].precio : p.precio;
        const pct = promoAbierta() ? descuentoPct(new Date()) : 0;
        return { id, nombre: nom(id), precio, precioPromo: pct ? conDescuento(precio, pct) : null, precioPromoLuego: pct ? conDescuento(precio, PROMO.pctPrimeros) : null, waAutoMes: p.waAutoMes, profesionales: p.profesionales };
      }),
      promo: promoAbierta() ? { pctHoy: descuentoPct(new Date()), pctVerano: PROMO.pctVerano, pctPrimeros: PROMO.pctPrimeros, meses: PROMO.meses, veranoHasta: PROMO.veranoHasta } : null,
      profesionalExtraArs: PROFESIONAL_EXTRA_ARS,
      pagosDisponibles: !!this.config.get('MP_ACCESS_TOKEN'),
    };
  }

  /** ¿Puede mandar un aviso automático más este mes? (confirmación o recordatorio) */
  async puedeEnviarWaAuto(doctorId: string | null | undefined): Promise<{ ok: boolean; usados: number; limite: number }> {
    if (!doctorId) return { ok: true, usados: 0, limite: -1 };
    const e = await this.estado(doctorId);
    const ok = e.whatsapp.limite < 0 || e.whatsapp.usados < e.whatsapp.limite;
    if (!ok) await this.avisarLimite(doctorId, e.whatsapp.limite).catch(() => {});
    return { ok, usados: e.whatsapp.usados, limite: e.whatsapp.limite };
  }

  async registrarEnvio(doctorId: string | null | undefined, tipo: string, telefono?: string | null, appointmentId?: string | null, wamid?: string | null, cobrable = true) {
    await this.db.query(
      `INSERT INTO whatsapp_envios (doctor_id, appointment_id, tipo, telefono, wamid, cobrable) VALUES ($1, $2, $3, $4, $5, $6)`,
      [doctorId || null, appointmentId || null, tipo, telefono || null, wamid || null, cobrable],
    ).catch((e) => this.logger.warn(`No se pudo registrar el envío: ${e.message}`));
  }

  /** Una sola vez por mes: aviso en la campanita cuando se alcanza el cupo */
  private async avisarLimite(doctorId: string, limite: number) {
    const ya = await this.db.queryOne(
      `SELECT 1 FROM whatsapp_envios WHERE doctor_id = $1 AND tipo = 'limite' AND created_at >= $2`, [doctorId, this.inicioMes()]);
    if (ya) return;
    await this.registrarEnvio(doctorId, 'limite');
    await this.db.query(
      `INSERT INTO inbox_notifications (recipient_type, recipient_id, title, body, category, data)
       VALUES ('doctor', $1, $2, $3, 'plan', '{"link":"/portal#plan"}')`,
      limite === 0
        ? [doctorId, 'Tu prueba gratis terminó: los avisos automáticos están pausados',
            'Tus pacientes y turnos siguen disponibles. Para volver a mandar confirmaciones y recordatorios automáticos por WhatsApp y emitir recetas, elegí un plan en Mi plan.']
        : [doctorId, `Llegaste a los ${limite} avisos automáticos del mes`,
            'Los recordatorios que faltan quedan en el Dashboard para enviarlos con un toque desde tu WhatsApp. Si necesitás más, pasate a un plan con más avisos en Mi plan.'],
    );
    this.logger.log(`Médico ${doctorId} alcanzó el cupo de ${limite} avisos automáticos`);
  }
}
