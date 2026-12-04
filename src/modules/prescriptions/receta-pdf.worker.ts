// Hilo que genera el QR y el PDF de las recetas (worker_threads). Recibe los datos ya leídos de la base.
import { parentPort } from 'worker_threads';
import { renderRecetaPdf } from './receta-pdf-render';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const QRCode = require('qrcode');

parentPort?.on('message', async (m: { id: number; rx: any; url: string; opts: any }) => {
  try {
    let qr: string | null = null;
    try { qr = await QRCode.toDataURL(m.url, { width: 120, margin: 1, color: { dark: '#1B2A20', light: '#FFFFFF' } }); } catch { qr = null; }
    const pdf = await renderRecetaPdf(m.rx, qr, m.opts || {});
    const copia = new Uint8Array(pdf);  // copia propia para transferirla sin copiar otra vez
    parentPort!.postMessage({ id: m.id, ok: true, pdf: copia }, [copia.buffer]);
  } catch (e) {
    parentPort!.postMessage({ id: m.id, ok: false, error: String(e?.message || e) });
  }
});
