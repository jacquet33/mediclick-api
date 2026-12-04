import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { existsSync } from 'fs';
import { join } from 'path';
import { Worker } from 'worker_threads';
import { OpcionesPdf, PrescriptionData, renderRecetaPdf } from './receta-pdf-render';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const QRCode = require('qrcode');

type Pendiente = { resolve: (b: Buffer) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

/**
 * Pool de hilos para generar PDF de recetas (CPU) sin frenar el hilo principal de Node, que sigue
 * atendiendo pedidos mientras tanto. Cantidad: PDF_HILOS (por defecto 2). Si el hilo no puede arrancar
 * (por ejemplo corriendo con ts-node), genera en el hilo principal como antes.
 */
@Injectable()
export class HilosPdf implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('HilosPdf');
  private hilos: { w: Worker; ocupado: number }[] = [];
  private pendientes = new Map<number, Pendiente>();
  private sec = 0;
  private readonly archivo = join(__dirname, 'receta-pdf.worker.js');
  private disponible = existsSync(this.archivo);
  private cerrando = false;

  /** Arranca los hilos con la API, así el primer PDF no paga el arranque (~300 ms) */
  onModuleInit() {
    if (this.disponible && process.env.PDF_HILOS !== '0' && process.env.ROL !== 'worker') { try { this.elegir(); } catch (e) { this.logger.warn(`Sin hilos de PDF: ${e.message}`); this.disponible = false; } }
  }

  private crear() {
    const w = new Worker(this.archivo);
    const h = { w, ocupado: 0 };
    w.on('message', (m: { id: number; ok: boolean; pdf?: Uint8Array; error?: string }) => {
      const p = this.pendientes.get(m.id);
      if (!p) return;
      this.pendientes.delete(m.id);
      clearTimeout(p.timer);
      h.ocupado = Math.max(0, h.ocupado - 1);
      if (m.ok && m.pdf) p.resolve(Buffer.from(m.pdf.buffer, m.pdf.byteOffset, m.pdf.byteLength));
      else p.reject(new Error(m.error || 'No se pudo generar el PDF'));
    });
    w.on('error', (e) => this.logger.error(`Hilo de PDF: ${e.message}`));
    w.on('exit', (code) => {
      this.hilos = this.hilos.filter((x) => x !== h);
      if (code !== 0 && !this.cerrando) this.logger.warn(`Hilo de PDF terminó (${code}); se crea otro al próximo pedido`);
    });
    w.unref();
    this.hilos.push(h);
    return h;
  }

  private elegir() {
    const max = Math.max(1, Math.min(8, Number(process.env.PDF_HILOS) || 2));
    while (this.hilos.length < max) this.crear();
    return this.hilos.reduce((a, b) => (b.ocupado < a.ocupado ? b : a));
  }

  async generar(rx: PrescriptionData, url: string, opts: OpcionesPdf = {}): Promise<Buffer> {
    if (!this.disponible || process.env.PDF_HILOS === '0') {
      let qr: string | null = null;
      try { qr = await QRCode.toDataURL(url, { width: 120, margin: 1, color: { dark: '#1B2A20', light: '#FFFFFF' } }); } catch { qr = null; }
      return renderRecetaPdf(rx, qr, opts);
    }
    const h = this.elegir();
    const id = ++this.sec;
    h.ocupado++;
    return new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendientes.delete(id);
        h.ocupado = Math.max(0, h.ocupado - 1);
        reject(new Error('El PDF tardó demasiado en generarse'));
      }, 20_000);
      this.pendientes.set(id, { resolve, reject, timer });
      h.w.postMessage({ id, rx, url, opts });
    });
  }

  async onModuleDestroy() {
    this.cerrando = true;
    await Promise.all(this.hilos.map((h) => h.w.terminate().catch(() => 0)));
  }
}
