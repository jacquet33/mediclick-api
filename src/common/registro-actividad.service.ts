import { correTareas } from './rol';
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
  private timerCadena: NodeJS.Timeout | null = null;
  private encadenando = false;
  constructor(private db: DatabaseService, private avisos: AvisosAdminService) {}

  onModuleInit() {
    if (!correTareas()) return;  // en el rol api las tareas corren en el worker
    this.timer = setInterval(() => this.db.conBloqueo('tarea:sello-registro', () => this.sellar()).catch(() => undefined), 60 * 60_000);
    // Encadenar los pendientes cada segundo (si hay muchos, sigue hasta vaciar)
    this.timerCadena = setInterval(() => {
      if (this.encadenando) return;
      this.encadenando = true;
      this.vaciar().catch((e) => this.logger.error(`Encadenar registro: ${e.message}`)).finally(() => { this.encadenando = false; });
    }, 1000);
    setTimeout(() => this.db.conBloqueo('tarea:sello-registro', () => this.sellar()).catch(() => undefined), 90_000);
  }
  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.timerCadena) clearInterval(this.timerCadena);
    // Lo pendiente ya está guardado en la base: si no se encadena ahora, lo hace el próximo worker
  }

  static hashFila(f: { hash_anterior: string; created_at: string; actor_tipo: string; actor_id: string | null; accion: string; recurso: string | null; recurso_id: string | null; ip: string | null; clave_id: string; detalle_cifrado: string | null }) {
    return createHash('sha256').update([
      f.hash_anterior, f.created_at, f.actor_tipo, f.actor_id || '', f.accion, f.recurso || '', f.recurso_id || '', f.ip || '', f.clave_id, f.detalle_cifrado || '',
    ].join('|')).digest('hex');
  }

  // Outbox: registrar() guarda el evento al instante en registro_actividad_pendientes (un INSERT, sin
  // bloqueo, durable). El worker los encadena en orden cada segundo, en tandas, con un solo bloqueo.
  // Así ningún pedido espera por la cadena de hashes y, si un proceso se cae, no se pierde ningún evento.

  /** Nunca frena la operación que registra. Con `cliente`, el evento entra en la misma transacción. */
  registrar(e: EventoActividad, cliente?: { query: (q: string, p?: any[]) => Promise<any> }): Promise<void> {
    let vals: any[];
    try {
      vals = [
        new Date().toISOString(), e.actorTipo, e.actorId || null, e.accion.slice(0, 40),
        e.recurso ? e.recurso.slice(0, 40) : null, e.recursoId ? String(e.recursoId).slice(0, 200) : null,
        e.ip ? String(e.ip).slice(0, 64) : null, claveActualId(),
        e.detalle && Object.keys(e.detalle).length ? cifrar(JSON.stringify(e.detalle)) : null,
      ];
    } catch (err) {
      this.logger.error(`No se pudo registrar ${e.accion}: ${err.message}`);
      return Promise.resolve();
    }
    const sql = `INSERT INTO registro_actividad_pendientes (created_at, actor_tipo, actor_id, accion, recurso, recurso_id, ip, clave_id, detalle_cifrado)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`;
    const p = (cliente ? cliente.query(sql, vals) : this.db.query(sql, vals)).then(() => undefined);
    // Dentro de una transacción el error tiene que subir (para que se deshaga todo); fuera, solo se avisa
    return cliente ? p : p.catch((err) => this.logger.error(`No se pudo registrar ${e.accion}: ${err.message}`));
  }

  /** Worker: pasa los pendientes a la cadena, en orden de llegada. Devuelve cuántos encadenó. */
  async encadenar(lote = 500): Promise<number> {
    return this.db.transaction(async (c) => {
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('registro_actividad'))`);
      const pend = await c.query(
        `SELECT id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at, actor_tipo, actor_id::text,
                accion, recurso, recurso_id, ip, clave_id, detalle_cifrado
           FROM registro_actividad_pendientes ORDER BY id LIMIT ${Math.min(Math.max(lote, 1), 2000)} FOR UPDATE SKIP LOCKED`);
      if (!pend.rows.length) return 0;
      const ult = await c.query(`SELECT hash FROM registro_actividad ORDER BY n DESC LIMIT 1`);
      let anterior: string = ult.rows[0]?.hash || GENESIS;
      // Una fila por INSERT dentro de la misma transacción: n (serial) queda en el orden de la cadena
      for (const f of pend.rows) {
        const fila = { ...f, hash_anterior: anterior };
        const hash = RegistroActividadService.hashFila(fila);
        await c.query(
          `INSERT INTO registro_actividad (created_at, actor_tipo, actor_id, accion, recurso, recurso_id, ip, clave_id, detalle_cifrado, hash_anterior, hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [fila.created_at, fila.actor_tipo, fila.actor_id, fila.accion, fila.recurso, fila.recurso_id, fila.ip, fila.clave_id, fila.detalle_cifrado, fila.hash_anterior, hash]);
        anterior = hash;
      }
      await c.query(`DELETE FROM registro_actividad_pendientes WHERE id = ANY($1::bigint[])`, [pend.rows.map((r: any) => r.id)]);
      return pend.rows.length;
    });
  }

  /** Encadena todo lo pendiente (pruebas y apagado del worker) */
  async vaciar(): Promise<void> {
    for (let i = 0; i < 1000; i++) if (!(await this.encadenar())) return;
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
    // Lo encadenado y lo que todavía espera al worker (hash null = pendiente, se encadena en segundos)
    const rows = await this.db.queryMany(
      `SELECT n, created_at, actor_tipo, actor_id, accion, ip, detalle_cifrado, hash FROM registro_actividad WHERE recurso = $1 AND recurso_id = $2
       UNION ALL
       SELECT NULL, created_at, actor_tipo, actor_id, accion, ip, detalle_cifrado, NULL FROM registro_actividad_pendientes WHERE recurso = $1 AND recurso_id = $2
       ORDER BY created_at`,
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
              (SELECT max(dia) FROM registro_actividad_sellos) AS ultimo_sello,
              (SELECT count(*)::int FROM registro_actividad_pendientes) AS pendientes
         FROM registro_actividad`);
  }
}
