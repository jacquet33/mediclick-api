import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { ADICIONAL_WA_ARS, ADICIONAL_WA_USD, PLANES, PLANES_ODONTO } from './planes.service';

/**
 * Los planes tienen precio en dólares (US$ 12 / 18 / 35) y se cobran en pesos por Mercado Pago
 * al dólar oficial del día (Banco Nación, venta). Una consulta por día a dolarapi.com:
 * actualiza el precio en pesos de los planes (mp_plans y PLANES) para las suscripciones nuevas.
 * Si la consulta falla, quedan los últimos valores.
 */
@Injectable()
export class CotizacionService implements OnModuleInit {
  private readonly logger = new Logger('Cotizacion');
  constructor(private db: DatabaseService) {}

  onModuleInit() {
    if (process.env.ROL === 'api') return; // la tarea corre en el worker (o en "todo")
    setTimeout(() => this.actualizar().catch(() => {}), 45_000);
    setInterval(() => this.actualizar().catch(() => {}), 6 * 3600_000);
  }

  /** Dólar oficial (venta) más reciente guardado */
  async venta(): Promise<number> {
    const u = await this.db.queryOne<{ venta: string }>(`SELECT venta FROM cotizacion_dolar ORDER BY fecha DESC LIMIT 1`).catch(() => null);
    return u ? Number(u.venta) : 0;
  }

  /** Redondeo a $100 para que el precio en pesos sea prolijo */
  static enPesos(usd: number, venta: number) { return Math.round((usd * venta) / 100) * 100; }

  async actualizar() {
    await this.db.conBloqueo('tarea:cotizacion-dolar', async () => {
      let venta = 0;
      const hoy = (await this.db.queryOne<{ venta: string }>(`SELECT venta FROM cotizacion_dolar WHERE fecha = (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`).catch(() => null));
      if (hoy) venta = Number(hoy.venta);
      else {
        try {
          const r = await fetch('https://dolarapi.com/v1/dolares/oficial', { signal: AbortSignal.timeout(10_000) });
          const j: any = await r.json();
          venta = Number(j?.venta);
          if (!(venta > 100 && venta < 100000)) throw new Error(`valor raro: ${j?.venta}`);
          await this.db.query(`INSERT INTO cotizacion_dolar (fecha, venta) VALUES ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date, $1) ON CONFLICT (fecha) DO NOTHING`, [venta]);
        } catch (e: any) {
          const u = await this.db.queryOne<{ venta: string }>(`SELECT venta FROM cotizacion_dolar ORDER BY fecha DESC LIMIT 1`).catch(() => null);
          venta = u ? Number(u.venta) : 0;
          this.logger.warn(`No se pudo consultar el dólar (${String(e.message).slice(0, 80)}); ${venta ? 'se usa el último: ' + venta : 'quedan los precios cargados'}`);
          if (!venta) return;
        }
      }
      const cambios: string[] = [];
      for (const p of [...Object.values(PLANES), ...Object.values(PLANES_ODONTO)] as any[]) {
        if (!p.mpPlan) continue;
        // Dic 2026: los planes tienen precio fijo en pesos; solo los que siguen en dólares se convierten
        const ars = p.usd ? CotizacionService.enPesos(p.usd, venta) : p.precio;
        p.precio = ars;
        const r = await this.db.query(`UPDATE mp_plans SET amount = $2 WHERE internal_plan = $1 AND amount <> $2`, [p.mpPlan, ars]).catch(() => null);
        if ((r as any)?.rowCount) cambios.push(`${p.nombre} $${ars}`);
        const arsWa = p.usd ? CotizacionService.enPesos(p.usd + ADICIONAL_WA_USD, venta) : ars + ADICIONAL_WA_ARS;
        await this.db.query(`UPDATE mp_plans SET amount = $2 WHERE internal_plan = $1 AND amount <> $2`, [`${p.mpPlan}_wa`, arsWa]).catch(() => null);
      }
      if (cambios.length) this.logger.log(`Dólar oficial $${venta}: precios en pesos ${cambios.join(', ')}`);
    });
  }
}
