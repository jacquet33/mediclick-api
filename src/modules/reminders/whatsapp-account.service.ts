import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../database/database.service';

const GRAPH = 'https://graph.facebook.com/v21.0';

/** Plantillas que se crean en la cuenta de WhatsApp Business de cada médico al conectarla */
export const PLANTILLAS = [
  {
    name: 'recordatorio_turno',
    text: 'Hola {{1}}, te recordamos tu turno de mañana con Dr/a. {{2}} a las {{3}} hs en {{4}}. Respondé SI para confirmar o CANCELAR si no podés asistir.',
    example: ['Juan', 'Ana Pérez', '10:00', 'Consultorio Centro'],
  },
  {
    name: 'confirmacion_turno',
    text: 'Hola {{1}}, tu turno con Dr/a. {{2}} quedó agendado para el {{3}} a las {{4}} hs. Te lo vamos a recordar el día anterior por este medio. Si tenés alguna duda, respondé este mensaje.',
    example: ['Juan', 'Ana Pérez', 'jueves 12/11', '10:00'],
  },
  // Seguimiento post-consulta. El texto no incluye datos de salud: el detalle se abre en el link (con parte del DNI).
  {
    name: 'resumen_consulta',
    text: 'Hola {{1}}, Dr/a. {{2}} te dejó el resumen de tu consulta del {{3}}, con las indicaciones y el próximo control. Para verlo tocá el botón y confirmá tu identidad.',
    example: ['Juan', 'Ana Pérez', 'jueves 12/11'],
    buttons: [{ type: 'URL', text: 'Ver resumen', url: '{{BASE}}/consulta/{{1}}', example: ['{{BASE}}/consulta/a1b2c3d4'] }],
  },
  {
    name: 'seguimiento_consulta',
    text: 'Hola {{1}}, ¿cómo seguís después de tu consulta del {{2}} con Dr/a. {{3}}? Elegí una opción y tu respuesta le llega al consultorio.',
    example: ['Juan', 'jueves 12/11', 'Ana Pérez'],
    buttons: [{ type: 'QUICK_REPLY', text: 'Estoy mejor' }, { type: 'QUICK_REPLY', text: 'Sigo igual' }, { type: 'QUICK_REPLY', text: 'Estoy peor' }],
  },
  {
    name: 'control_turno',
    text: 'Hola {{1}}, Dr/a. {{2}} te indicó un control para {{3}}. Ya podés reservar tu turno desde el botón. Si ya lo sacaste, no hace falta que hagas nada.',
    example: ['Juan', 'Ana Pérez', 'marzo'],
    buttons: [{ type: 'URL', text: 'Reservar turno', url: '{{BASE}}/reservar/{{1}}', example: ['{{BASE}}/reservar/dra-ana-perez'] }],
  },
  // Recordatorio con botones: el paciente confirma o cancela con un toque (si no está aprobada, se usa recordatorio_turno)
  {
    name: 'recordatorio_turno_botones',
    text: 'Hola {{1}}, te recordamos tu turno de mañana con Dr/a. {{2}} a las {{3}} hs en {{4}}. ¿Asistís?',
    example: ['Juan', 'Ana Pérez', '10:00', 'Consultorio Centro'],
    buttons: [{ type: 'QUICK_REPLY', text: 'Confirmo' }, { type: 'QUICK_REPLY', text: 'Necesito cancelar' }],
  },
  // Aviso de turno reprogramado por el consultorio (si no está aprobada, se usa confirmacion_turno)
  {
    name: 'turno_reprogramado',
    text: 'Hola {{1}}, tu turno con Dr/a. {{2}} cambió de horario: ahora es el {{3}} a las {{4}} hs. ¿Te queda bien?',
    example: ['Juan', 'Ana Pérez', 'jueves 12/11', '10:00'],
    buttons: [{ type: 'QUICK_REPLY', text: 'Confirmo' }, { type: 'QUICK_REPLY', text: 'Necesito cancelar' }],
  },
  // Recordatorio el mismo día, unas horas antes
  {
    name: 'turno_hoy',
    text: 'Hola {{1}}, hoy tenés turno con Dr/a. {{2}} a las {{3}} hs en {{4}}. Si no podés asistir, avisanos con el botón así otro paciente puede usar el horario.',
    example: ['Juan', 'Ana Pérez', '10:00', 'Consultorio Centro'],
    buttons: [{ type: 'QUICK_REPLY', text: 'Confirmo' }, { type: 'QUICK_REPLY', text: 'Necesito cancelar' }],
  },
  // El consultorio canceló el turno (agenda cerrada, imprevisto del médico)
  {
    name: 'turno_cancelado_consultorio',
    text: 'Hola {{1}}, tu turno con Dr/a. {{2}} del {{3}} a las {{4}} hs fue cancelado por el consultorio. Disculpá las molestias. Podés sacar un nuevo turno desde el botón.',
    example: ['Juan', 'Ana Pérez', 'jueves 12/11', '10:00'],
    buttons: [{ type: 'URL', text: 'Sacar nuevo turno', url: '{{BASE}}/reservar/{{1}}', example: ['{{BASE}}/reservar/dra-ana-perez'] }],
  },
  // Lista de espera: se liberó un horario
  {
    name: 'turno_disponible_espera',
    text: 'Hola {{1}}, se liberó un turno con Dr/a. {{2}} el {{3}} a las {{4}} hs. Estabas en la lista de espera: si lo querés, reservalo desde el botón antes de que lo tome otro paciente.',
    example: ['Juan', 'Ana Pérez', 'jueves 12/11', '10:00'],
    buttons: [{ type: 'URL', text: 'Reservar turno', url: '{{BASE}}/reservar/{{1}}', example: ['{{BASE}}/reservar/dra-ana-perez'] }],
  },
  // El paciente no vino: invitación a reprogramar
  {
    name: 'ausente_reprogramar',
    text: 'Hola {{1}}, hoy no pudimos verte en tu turno de las {{2}} hs con Dr/a. {{3}}. Si querés, podés sacar un nuevo turno desde el botón.',
    example: ['Juan', '10:00', 'Ana Pérez'],
    buttons: [{ type: 'URL', text: 'Sacar nuevo turno', url: '{{BASE}}/reservar/{{1}}', example: ['{{BASE}}/reservar/dra-ana-perez'] }],
  },
  // Resumen de consulta, texto nuevo (la primera versión fue rechazada por Meta)
  {
    name: 'resumen_consulta_v2',
    text: 'Hola {{1}}, Dr/a. {{2}} dejó disponible el resumen de tu consulta del {{3}}. Para verlo tocá el botón; te vamos a pedir parte de tu DNI.',
    example: ['Juan', 'Ana Pérez', 'jueves 12/11'],
    buttons: [{ type: 'URL', text: 'Ver resumen', url: '{{BASE}}/consulta/{{1}}', example: ['{{BASE}}/consulta/a1b2c3d4'] }],
  },
  // v3: texto de aviso de servicio (Meta rechazó v1 y v2 por "Category mismatch")
  {
    name: 'resumen_consulta_v3',
    text: 'Hola {{1}}, el resumen de tu consulta con Dr/a. {{2}} del {{3}} ya está disponible. Podés verlo desde el botón; por seguridad te vamos a pedir parte de tu DNI.',
    example: ['Juan', 'Ana Pérez', 'jueves 12/11'],
    buttons: [{ type: 'URL', text: 'Ver resumen', url: '{{BASE}}/consulta/{{1}}', example: ['{{BASE}}/consulta/a1b2c3d4'] }],
  },
  // Receta electrónica (cuando se habilite ReNaPDiS)
  {
    name: 'receta_disponible',
    text: 'Hola {{1}}, Dr/a. {{2}} te envió una receta electrónica el {{3}}. Desde el botón la ves y la presentás en la farmacia.',
    example: ['Juan', 'Ana Pérez', 'jueves 12/11'],
    buttons: [{ type: 'URL', text: 'Ver receta', url: '{{BASE}}/retirar/{{1}}', example: ['{{BASE}}/retirar/a1b2c3d4'] }],
  },
] as { name: string; text: string; example: string[]; buttons?: any[] }[];

export interface CredWa { phoneNumberId: string; token: string }

/**
 * Conexión del WhatsApp Business de cada médico (registro integrado de Meta / "Embedded Signup").
 * Necesita: META_APP_ID, META_APP_SECRET, META_ES_CONFIG_ID (Configuration ID del registro integrado) y ENCRYPTION_KEY.
 */
@Injectable()
export class WhatsappAccountService {
  private readonly logger = new Logger('WhatsappAccount');
  constructor(private db: DatabaseService, private config: ConfigService) {}

  get disponible() {
    return !!(this.config.get('META_APP_ID') && this.config.get('META_APP_SECRET') && this.config.get('META_ES_CONFIG_ID') && this.config.get('ENCRYPTION_KEY'));
  }

  /** Medio de pago en Meta: sin él, Meta acepta los envíos pero no los entrega. Se consulta a Meta como mucho cada 30 min. */
  private pagoCache = new Map<string, { t: number; v: any }>();
  private async medioDePago(doctorId: string): Promise<{ ok: boolean | null; waba?: string; business?: string; portfolio?: string }> {
    const c = this.pagoCache.get(doctorId);
    if (c && Date.now() - c.t < 30 * 60_000) return c.v;
    let v: any = { ok: null };
    try {
      const key = this.config.get<string>('ENCRYPTION_KEY');
      const w = await this.db.queryOne(`SELECT waba_id, pgp_sym_decrypt(token_enc, $2) AS token FROM doctor_whatsapp_accounts WHERE doctor_id = $1`, [doctorId, key]);
      if (w?.waba_id && w?.token) {
        const r = await fetch(`https://graph.facebook.com/v21.0/${w.waba_id}?fields=currency,owner_business_info`, { headers: { Authorization: `Bearer ${w.token}` }, signal: AbortSignal.timeout(8000) });
        const j: any = await r.json();
        if (!j.error) v = { ok: !!j.currency, waba: w.waba_id, business: j.owner_business_info?.id, portfolio: j.owner_business_info?.name };
      }
    } catch { /* sin respuesta de Meta: no se muestra el aviso */ }
    this.pagoCache.set(doctorId, { t: Date.now(), v });
    return v;
  }

  async estado(doctorId: string) {
    const r = await this.db.queryOne(
      `SELECT display_phone, verified_name, connected_at, templates, compartido FROM doctor_whatsapp_accounts WHERE doctor_id = $1`, [doctorId]);
    const d = await this.db.queryOne(`SELECT phone FROM doctors WHERE id = $1`, [doctorId]);
    const delConsultorio = r ? null : await this.cuentaCompartida(doctorId);
    return {
      disponible: this.disponible,
      telefonoMedico: d?.phone || null,
      central: !!this.config.get('WHATSAPP_TOKEN'),
      appId: this.config.get('META_APP_ID') || null,
      configId: this.config.get('META_ES_CONFIG_ID') || null,
      conectado: !!r,
      numero: r?.display_phone || null,
      nombre: r?.verified_name || null,
      conectadoEl: r?.connected_at || null,
      plantillas: r?.templates || null,
      compartido: !!r?.compartido,
      pago: r ? await this.medioDePago(doctorId) : null,
      // Sin número propio: el WhatsApp del consultorio que comparte otro profesional
      delConsultorio: delConsultorio ? { numero: delConsultorio.display_phone, nombre: delConsultorio.verified_name, medico: delConsultorio.medico } : null,
    };
  }

  private async graph(path: string, token: string, init?: { method?: string; body?: any }) {
    const r = await fetch(`${GRAPH}/${path}`, {
      method: init?.method || 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
      body: init?.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message || `Meta ${r.status}`);
    return j;
  }

  /** El médico terminó el registro integrado: se cambia el código por un token y se guarda su número */
  async conectar(doctorId: string, dto: { code?: string; wabaId?: string; phoneNumberId?: string; coexistencia?: boolean }) {
    if (!this.disponible) throw new BadRequestException('La conexión con WhatsApp todavía no está habilitada en la plataforma');
    const code = String(dto?.code || ''), wabaId = String(dto?.wabaId || '');
    let phoneId = String(dto?.phoneNumberId || '');
    const coexistencia = !!dto?.coexistencia;
    if (!code || !/^\d+$/.test(wabaId) || (phoneId && !/^\d+$/.test(phoneId))) throw new BadRequestException('Faltan datos de Meta. Probá conectar de nuevo.');

    const q = new URLSearchParams({ client_id: this.config.get('META_APP_ID')!, client_secret: this.config.get('META_APP_SECRET')!, code });
    const tr = await fetch(`${GRAPH}/oauth/access_token?${q}`, { signal: AbortSignal.timeout(15_000) });
    const tj: any = await tr.json().catch(() => ({}));
    if (!tr.ok || !tj.access_token) throw new BadRequestException('Meta no aceptó la conexión: ' + (tj?.error?.message || tr.status));
    const token = tj.access_token as string;

    // Con la app de WhatsApp Business (coexistencia) Meta solo informa la cuenta: el número se busca en ella
    if (!phoneId) {
      const nums: any = await this.graph(`${wabaId}/phone_numbers?fields=id,display_phone_number`, token).catch(() => ({}));
      phoneId = String(nums?.data?.[0]?.id || '');
      if (!/^\d+$/.test(phoneId)) throw new BadRequestException('Meta no informó el número conectado. Probá de nuevo en unos minutos.');
    }
    const info = await this.graph(`${phoneId}?fields=display_phone_number,verified_name`, token).catch(() => ({} as any));
    if (coexistencia) {
      // El número sigue funcionando en la app del celular: NO se registra (eso lo pasaría a solo API).
      // Meta pide sincronizar contactos e historial dentro de las 24 h para habilitar los envíos.
      for (const sync_type of ['smb_app_state_sync', 'history']) {
        await this.graph(`${phoneId}/smb_app_data`, token, { method: 'POST', body: { messaging_product: 'whatsapp', sync_type } })
          .catch((e) => this.logger.warn(`smb_app_data ${sync_type} ${phoneId}: ${e.message}`));
      }
    } else {
      // Número solo para la API: registrarlo en la Cloud API (sin esto Meta rechaza los envíos con 133010)
      const pin = String(Math.floor(100000 + Math.random() * 900000));
      await this.graph(`${phoneId}/register`, token, { method: 'POST', body: { messaging_product: 'whatsapp', pin } })
        .catch((e) => this.logger.warn(`register ${phoneId}: ${e.message}`));
    }
    // Que los avisos (entregado, leído, respuestas) de su número lleguen a nuestro webhook
    await this.graph(`${wabaId}/subscribed_apps`, token, { method: 'POST' }).catch((e) => this.logger.warn(`subscribed_apps ${wabaId}: ${e.message}`));
    const plantillas = await this.crearPlantillas(wabaId, token);

    await this.db.query(
      `INSERT INTO doctor_whatsapp_accounts (doctor_id, waba_id, phone_number_id, display_phone, verified_name, token_enc, templates)
       VALUES ($1,$2,$3,$4,$5, pgp_sym_encrypt($6, $7), $8)
       ON CONFLICT (doctor_id) DO UPDATE SET waba_id = EXCLUDED.waba_id, phone_number_id = EXCLUDED.phone_number_id,
         display_phone = EXCLUDED.display_phone, verified_name = EXCLUDED.verified_name, token_enc = EXCLUDED.token_enc,
         templates = EXCLUDED.templates, connected_at = now(), updated_at = now()`,
      [doctorId, wabaId, phoneId, info.display_phone_number || null, info.verified_name || null, token, this.config.get('ENCRYPTION_KEY'), JSON.stringify(plantillas)],
    );
    // Con su número conectado, los recordatorios salen solos
    await this.db.query(
      `INSERT INTO doctor_reminder_settings (doctor_id, whatsapp_reminder_mode) VALUES ($1, 'auto')
       ON CONFLICT (doctor_id) DO UPDATE SET whatsapp_reminder_mode = 'auto', updated_at = now()`, [doctorId]);
    this.logger.log(`WhatsApp conectado para el médico ${doctorId} (${info.display_phone_number || phoneId}${coexistencia ? ', con la app de WhatsApp Business' : ''})`);
    return this.estado(doctorId);
  }

  /** Componentes de la plantilla para crearla en Meta (los links usan el dominio del sitio) */
  componentes(p: (typeof PLANTILLAS)[number]) {
    const base = (this.config.get<string>('BASE_URL') || 'https://tusrecetasmed.com').replace(/\/$/, '');
    const comps: any[] = [{ type: 'BODY', text: p.text, example: { body_text: [p.example] } }];
    if (p.buttons?.length) comps.push({ type: 'BUTTONS', buttons: JSON.parse(JSON.stringify(p.buttons).split('{{BASE}}').join(base)) });
    return comps;
  }

  /** Crea en las cuentas ya conectadas las plantillas nuevas que todavía no tienen (idempotente) */
  async sincronizarPlantillas() {
    const key = this.config.get('ENCRYPTION_KEY');
    if (!key) return;
    const cuentas = await this.db.queryMany<any>(
      `SELECT doctor_id, waba_id, templates, pgp_sym_decrypt(token_enc, $1) AS token FROM doctor_whatsapp_accounts`, [key]).catch(() => []);
    for (const c of cuentas) {
      const previas = c.templates || {};
      const faltan = PLANTILLAS.filter((p) => !previas[p.name] || String(previas[p.name]).startsWith('ERROR'));
      if (!faltan.length) continue;
      const nuevas = await this.crearPlantillas(c.waba_id, c.token, faltan);
      await this.db.query(`UPDATE doctor_whatsapp_accounts SET templates = COALESCE(templates, '{}'::jsonb) || $2::jsonb, updated_at = now() WHERE doctor_id = $1`,
        [c.doctor_id, JSON.stringify(nuevas)]);
      this.logger.log(`Plantillas nuevas en la cuenta de un médico: ${Object.entries(nuevas).map(([k, v]) => `${k}=${String(v).slice(0, 40)}`).join(', ')}`);
    }
  }

  private async crearPlantillas(wabaId: string, token: string, lista = PLANTILLAS) {
    const out: Record<string, string> = {};
    for (const p of lista) {
      try {
        const r = await this.graph(`${wabaId}/message_templates`, token, {
          method: 'POST',
          body: { name: p.name, language: 'es_AR', category: 'UTILITY', components: this.componentes(p) },
        });
        out[p.name] = r?.status || 'PENDING';
      } catch (e: any) {
        // Si ya existe en su cuenta, Meta responde error: la usamos igual
        out[p.name] = /exist/i.test(e.message) ? 'EXISTE' : 'ERROR: ' + String(e.message).slice(0, 120);
      }
    }
    return out;
  }

  async desconectar(doctorId: string) {
    await this.db.query(`DELETE FROM doctor_whatsapp_accounts WHERE doctor_id = $1`, [doctorId]);
    await this.db.query(`UPDATE doctor_reminder_settings SET whatsapp_reminder_mode = 'manual', updated_at = now() WHERE doctor_id = $1`, [doctorId]);
    return this.estado(doctorId);
  }

  /** Número y token del médico para enviar (null si no conectó su WhatsApp) */
  /** WhatsApp del médico o, si no tiene, el que comparte su consultorio / clínica */
  async credenciales(doctorId: string): Promise<CredWa | null> {
    const key = this.config.get('ENCRYPTION_KEY');
    if (!key || !doctorId) return null;
    let r = await this.db.queryOne(
      `SELECT phone_number_id, pgp_sym_decrypt(token_enc, $2) AS token FROM doctor_whatsapp_accounts WHERE doctor_id = $1`, [doctorId, key]).catch(() => null);
    if (!r) {
      const c = await this.cuentaCompartida(doctorId);
      if (c) r = await this.db.queryOne(
        `SELECT phone_number_id, pgp_sym_decrypt(token_enc, $2) AS token FROM doctor_whatsapp_accounts WHERE doctor_id = $1`, [c.doctor_id, key]).catch(() => null);
    }
    return r ? { phoneNumberId: r.phone_number_id, token: r.token } : null;
  }

  /** Cuenta compartida por otro profesional de alguno de los consultorios del médico */
  async cuentaCompartida(doctorId: string) {
    return this.db.queryOne<any>(
      `SELECT w.doctor_id, w.display_phone, w.verified_name, d.first_name || ' ' || d.last_name AS medico
         FROM doctor_whatsapp_accounts w
         JOIN doctors d ON d.id = w.doctor_id
         JOIN organization_doctors o1 ON o1.doctor_id = w.doctor_id
         JOIN organization_doctors o2 ON o2.organization_id = o1.organization_id
        WHERE w.compartido AND o2.doctor_id = $1 AND w.doctor_id <> $1
        ORDER BY w.connected_at LIMIT 1`, [doctorId]).catch(() => null);
  }

  /** Médicos cuyos avisos salen por el número de este médico (él y, si lo comparte, su equipo sin número propio) */
  async doctoresDelNumero(ownerDoctorId: string): Promise<string[]> {
    const r = await this.db.queryMany<any>(
      `SELECT DISTINCT o2.doctor_id FROM doctor_whatsapp_accounts w
         JOIN organization_doctors o1 ON o1.doctor_id = w.doctor_id
         JOIN organization_doctors o2 ON o2.organization_id = o1.organization_id
        WHERE w.doctor_id = $1 AND w.compartido
          AND NOT EXISTS (SELECT 1 FROM doctor_whatsapp_accounts x WHERE x.doctor_id = o2.doctor_id AND x.doctor_id <> $1)`, [ownerDoctorId]).catch(() => []);
    return Array.from(new Set([ownerDoctorId, ...r.map((x: any) => x.doctor_id)]));
  }

  async compartir(doctorId: string, compartido: boolean) {
    const r = await this.db.query(`UPDATE doctor_whatsapp_accounts SET compartido = $2 WHERE doctor_id = $1`, [doctorId, !!compartido]);
    if (!r.rowCount) throw new BadRequestException('Primero conectá tu WhatsApp');
    return this.estado(doctorId);
  }

  async conectados(): Promise<Set<string>> {
    const rows = await this.db.queryMany(`SELECT doctor_id FROM doctor_whatsapp_accounts`).catch(() => []);
    return new Set(rows.map((r: any) => r.doctor_id));
  }
}
