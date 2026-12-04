import { correTareas } from '../../common/rol';
import { Controller, Get, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { AdminOnly, Public } from '../../common/guards/auth.guard';
import { SkipThrottle } from '../../common/decorators/throttle.decorator';
import { RegistroActividadService } from '../../common/registro-actividad.service';

const SERVICIOS: Record<string, string> = {
  api: 'Plataforma web y apps',
  base: 'Base de datos',
  verificacion: 'Verificación de recetas (QR y CUIR)',
  repositorio: 'Envío al repositorio nacional',
};

/**
 * Monitoreo de disponibilidad (Disp. 1/2025 DNSISA: 99,8% mensual). Cada minuto prueba la base, la
 * verificación de recetas y la cola al repositorio; la página pública /estado muestra el resultado.
 */
@Injectable()
export class EstadoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Estado');
  private timer: NodeJS.Timeout | null = null;
  constructor(private db: DatabaseService) {}

  onModuleInit() {
    if (!correTareas()) return;  // en el rol api las tareas corren en el worker
    this.timer = setInterval(() => this.db.conBloqueo('tarea:estado', () => this.chequear()).catch(() => undefined), 60_000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private async medir(servicio: string, fn: () => Promise<string | void>) {
    const t = Date.now();
    let ok = true, detalle: string | null = null;
    try { detalle = (await Promise.race([fn(), new Promise<never>((_, r) => setTimeout(() => r(new Error('Sin respuesta en 5 s')), 5000))])) || null; }
    catch (e) { ok = false; detalle = String(e.message || e).slice(0, 200); }
    await this.db.query(`INSERT INTO estado_chequeos (servicio, ok, ms, detalle) VALUES ($1,$2,$3,$4)`, [servicio, ok, Date.now() - t, detalle]).catch(() => undefined);
  }

  async chequear() {
    // Con worker aparte, prueba la API de verdad por HTTP (API_INTERNA_URL); si no, este mismo proceso es la API
    await this.medir('api', async () => {
      const u = process.env.API_INTERNA_URL;
      if (!u) return;
      const r = await fetch(`${u.replace(/\/$/, '')}/api/v1/health`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    });
    await this.medir('base', async () => { await this.db.queryOne(`SELECT 1`); });
    await this.medir('verificacion', async () => { await this.db.queryOne(`SELECT id FROM prescriptions ORDER BY issued_at DESC LIMIT 1`); });
    await this.medir('repositorio', async () => {
      const r = await this.db.queryOne(`SELECT count(*) FILTER (WHERE status = 'error' AND attempts >= 20)::int AS fallidas FROM central_repo_submissions`);
      if (r?.fallidas > 0) throw new Error(`${r.fallidas} recetas sin poder enviar`);
    });
    // Los chequeos se guardan 400 días
    if (new Date().getMinutes() === 0) await this.db.query(`DELETE FROM estado_chequeos WHERE created_at < now() - interval '400 days'`).catch(() => undefined);
  }

  async publico() {
    const filas = await this.db.queryMany(
      `SELECT servicio, (created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AS dia, count(*)::int AS total, count(*) FILTER (WHERE ok)::int AS ok
         FROM estado_chequeos WHERE created_at > now() - interval '90 days' GROUP BY 1, 2 ORDER BY 2`);
    const ultimos = await this.db.queryMany(
      `SELECT DISTINCT ON (servicio) servicio, ok, ms, created_at FROM estado_chequeos ORDER BY servicio, created_at DESC`);
    const mes = await this.db.queryMany(
      `SELECT servicio, count(*)::int AS total, count(*) FILTER (WHERE ok)::int AS ok FROM estado_chequeos
        WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'America/Argentina/Buenos_Aires') AT TIME ZONE 'America/Argentina/Buenos_Aires' GROUP BY 1`);
    const pct = (ok: number, total: number) => (total ? Math.round((ok / total) * 100000) / 1000 : null);
    return {
      actualizado: new Date().toISOString(),
      objetivo: 99.8,
      servicios: Object.entries(SERVICIOS).map(([id, nombre]) => {
        const u = ultimos.find((x) => x.servicio === id);
        const m = mes.find((x) => x.servicio === id);
        const dias = filas.filter((x) => x.servicio === id);
        const tot = dias.reduce((a, x) => a + x.total, 0), oks = dias.reduce((a, x) => a + x.ok, 0);
        return {
          id, nombre,
          estado: !u ? 'sin_datos' : u.ok && Date.now() - new Date(u.created_at).getTime() < 5 * 60_000 ? 'operativo' : 'falla',
          ms: u?.ms ?? null,
          mes: m ? pct(m.ok, m.total) : null,
          dias90: pct(oks, tot),
          dias: dias.map((d) => ({ dia: new Date(d.dia).toISOString().slice(0, 10), pct: pct(d.ok, d.total) })),
        };
      }),
    };
  }
}

@Public()
@SkipThrottle()
@Controller('api/v1/public/estado')
export class EstadoController {
  constructor(private estado: EstadoService) {}
  @Get()
  get() { return this.estado.publico(); }
}

/** Administración del registro de actividad (solo administradores de la plataforma) */
@AdminOnly()
@Controller('api/v1/admin/registro-actividad')
export class RegistroActividadController {
  constructor(private registro: RegistroActividadService) {}
  @Get()
  resumen() { return this.registro.resumen(); }
  @Get('verificar')
  verificar() { return this.registro.verificar(); }
}
