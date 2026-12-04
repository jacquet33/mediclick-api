import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash } from 'crypto';
import { DatabaseService } from '../database/database.service';
import { AvisosAdminService } from './avisos-admin.service';
import { cifrar, claveActualId, descifrar } from './cifrado';

const GENESIS = '0'.repeat(64);

export interface EventoActividad {
  actorTipo: 'doctor' | 'staff' | 'patient' | 'farmacia' | 'publico' | 'sistema';
  actorId?: string | null;
  accion: string;
  recurso?: string;
  recursoId?: string | null;
  ip?: string | null;
  detalle?: Record<string, any>;
}

/**
 * Registro de actividad inalterable (Disp. 1/2025 DNSISA, Anexo I y III):
 * - solo agregado: un trigger en la base rechaza UPDATE, DELETE y TRUNCATE
 * - cada fila guarda el hash SHA-256 de la anterior: si alguien cambia o saca una fila, la cadena se rompe
 * - el detalle va cifrado con AES-256-GCM
 * - todos los días se sella el último hash y se manda por mail a los administradores (prueba externa)
 * Se conserva 5 años como mínimo.
 */
@Injectable()
export class RegistroActividadService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('RegistroActividad');
  private timer: NodeJS.Timeout | null = null;
  constructor(private db: DatabaseService, private avisos: AvisosAdminService) {}

  onModuleInit() {
    this.timer = setInterval(() => this.db.conBloqueo('tarea:sello-registro', () => this.sellar()).catch(() => undefined), 60 * 60_000);
    setTimeout(() => this.db.conBloqueo('tarea:sello-registro', () => this.sellar()).catch(() => undefined), 90_000);
  }
  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.vaciar().catch(() => undefined);  // lo pendiente se escribe antes de apagar
  }

  static hashFila(f: { hash_anterior: string; created_at: string; actor_tipo: string; actor_id: string | null; accion: string; recurso: string | null; recurso_id: string | null; ip: string | null; clave_id: string; detalle_cifrado: string | null }) {
    return createHash('sha256').update([
      f.hash_anterior, f.created_at, f.actor_tipo, f.actor_id || '', f.accion, f.recurso || '', f.recurso_id || '', f.ip || '', f.clave_id, f.detalle_cifrado || '',
    ].join('|')).digest('hex');
  }

  // Los eventos se juntan y se escriben en tandas (cada 100 ms o de a 200): un solo bloqueo y un solo
  // INSERT por tanda. Antes cada evento tomaba el bloqueo y una conexión: con carga alta hacía cola
  // (~190 ms por evento en la prueba de carga) y frenaba al resto de los pedidos.
  private cola: any[] = [];
  private timerTanda: NodeJS.Timeout | null = null;
  private escribiendo: Promise<void> | null = null;

  /** Nunca frena la operación que registra: si falla, queda en el log del servidor */
  registrar(e: EventoActividad): Promise<void> {
    try {
      this.cola.push({
        created_at: new Date().toISOString(),
        actor_tipo: e.actorTipo,
        actor_id: e.actorId || null,
        accion: e.accion.slice(0, 40),
        recurso: e.recurso ? e.recurso.slice(0, 40) : null,
        recurso_id: e.recursoId ? String(e.recursoId).slice(0, 200) : null,
        ip: e.ip ? String(e.ip).slice(0, 64) : null,
        clave_id: claveActualId(),
        detalle_cifrado: e.detalle && Object.keys(e.detalle).length ? cifrar(JSON.stringify(e.detalle)) : null,
      });
    } catch (err) {
      this.logger.error(`No se pudo registrar ${e.accion}: ${err.message}`);
      return Promise.resolve();
    }
    if (this.cola.length >= 200) this.vaciar();
    else if (!this.timerTanda) this.timerTanda = setTimeout(() => this.vaciar(), 100);
    return Promise.resolve();
  }

  /** Escribe lo que haya en la cola (espera a la tanda anterior para no desordenar la cadena) */
  async vaciar(): Promise<void> {
    if (this.timerTanda) { clearTimeout(this.timerTanda); this.timerTanda = null; }
    while (this.escribiendo) await this.escribiendo;
    if (!this.cola.length) return;
    const tanda = this.cola.splice(0, 200);
    this.escribiendo = this.escribir(tanda)
      .catch((err) => {
        this.logger.error(`No se pudo escribir una tanda de ${tanda.length} eventos: ${err.message}; se reintenta`);
        this.cola.unshift(...tanda);
        if (!this.timerTanda) this.timerTanda = setTimeout(() => this.vaciar(), 2000);
      })
      .finally(() => { this.escribiendo = null; });
    await this.escribiendo;
    if (this.cola.length && !this.timerTanda) this.timerTanda = setTimeout(() => this.vaciar(), 0);
  }

  private async escribir(tanda: any[]) {
    await this.db.transaction(async (c) => {
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('registro_actividad'))`);
      const ult = await c.query(`SELECT hash FROM registro_actividad ORDER BY n DESC LIMIT 1`);
      let anterior: string = ult.rows[0]?.hash || GENESIS;
      // Una fila por INSERT dentro de la misma transacción: n (serial) queda en el orden de la cadena
      for (const f of tanda) {
        const fila = { ...f, hash_anterior: anterior };
        const hash = RegistroActividadService.hashFila(fila);
        await c.query(
          `INSERT INTO registro_actividad (created_at, actor_tipo, actor_id, accion, recurso, recurso_id, ip, clave_id, detalle_cifrado, hash_anterior, hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [fila.created_at, fila.actor_tipo, fila.actor_id, fila.accion, fila.recurso, fila.recurso_id, fila.ip, fila.clave_id, fila.detalle_cifrado, fila.hash_anterior, hash]);
        anterior = hash;
      }
    });
  }

  /** Recorre toda la cadena y devuelve la primera fila rota (si la hay) */
  async verificar() {
    let anterior = GENESIS, n = 0, filas = 0;
    const lote = 2000;
    for (;;) {
      const rows = await this.db.queryMany(
        `SELECT n, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at, actor_tipo, actor_id::text, accion, recurso, recurso_id, ip, clave_id, detalle_cifrado, hash_anterior, hash
           FROM registro_actividad WHERE n > $1 ORDER BY n LIMIT ${lote}`, [n]);
      for (const r of rows) {
        if (r.hash_anterior !== anterior) return { ok: false, filas, rotaEn: Number(r.n), motivo: 'Falta una fila o se cambió el orden' };
        if (RegistroActividadService.hashFila(r) !== r.hash) return { ok: false, filas, rotaEn: Number(r.n), motivo: 'Una fila fue modificada' };
        anterior = r.hash; n = Number(r.n); filas++;
      }
      if (rows.length < lote) break;
    }
    const sellos = await this.db.queryMany(`SELECT s.dia, s.hasta_n, s.hash, r.hash AS actual FROM registro_actividad_sellos s LEFT JOIN registro_actividad r ON r.n = s.hasta_n ORDER BY s.dia DESC LIMIT 400`);
    const selloRoto = sellos.find((s) => s.actual !== s.hash);
    if (selloRoto) return { ok: false, filas, motivo: `No coincide el sello del ${String(selloRoto.dia).slice(0, 10)}` };
    return { ok: true, filas, ultimoHash: anterior, sellos: sellos.length };
  }

  /** Eventos de un recurso (por ejemplo una receta), con el detalle descifrado */
  async deRecurso(recurso: string, recursoId: string) {
    const rows = await this.db.queryMany(
      `SELECT n, created_at, actor_tipo, actor_id, accion, ip, detalle_cifrado, hash FROM registro_actividad WHERE recurso = $1 AND recurso_id = $2 ORDER BY n`,
      [recurso, recursoId]);
    return rows.map((r) => {
      let detalle: any = null;
      try { detalle = r.detalle_cifrado ? JSON.parse(descifrar(r.detalle_cifrado)) : null; } catch { detalle = { error: 'No se pudo descifrar' }; }
      const { detalle_cifrado, ...resto } = r;
      return { ...resto, detalle };
    });
  }

  /** Sella los días cerrados que falten (hora de Argentina) */
  async sellar() {
    const dias = await this.db.queryMany(
      `SELECT (created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AS dia, max(n) AS hasta_n, count(*) AS filas
         FROM registro_actividad
        WHERE (created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date < (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
          AND (created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date > COALESCE((SELECT max(dia) FROM registro_actividad_sellos), '2000-01-01')
        GROUP BY 1 ORDER BY 1`);
    for (const d of dias) {
      const h = await this.db.queryOne(`SELECT hash FROM registro_actividad WHERE n = $1`, [d.hasta_n]);
      await this.db.query(`INSERT INTO registro_actividad_sellos (dia, hasta_n, hash, filas) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [d.dia, d.hasta_n, h.hash, d.filas]);
      const dia = new Date(d.dia).toISOString().slice(0, 10);
      this.avisos.avisar('sello', `Sello del registro de actividad ${dia}`,
        `Último hash del ${dia}: ${h.hash}\nFila ${d.hasta_n} · ${d.filas} eventos ese día.\nGuardá este mail: permite demostrar que el registro no se modificó después.`);
    }
  }

  async resumen() {
    return this.db.queryOne(
      `SELECT count(*)::int AS eventos, max(created_at) AS ultimo,
              (SELECT count(*)::int FROM registro_actividad_sellos) AS sellos,
              (SELECT max(dia) FROM registro_actividad_sellos) AS ultimo_sello
         FROM registro_actividad`);
  }
}
