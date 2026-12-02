import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { EmailService } from '../modules/email/email.service';
import { PushNotificationService } from '../modules/push/push.service';

export type TipoAvisoAdmin = 'registro' | 'intento_app' | 'matricula' | 'pago' | 'pago_rechazado' | 'factura' | 'factura_error' | 'baja' | 'sello' | 'seguridad';

const ICONO: Record<TipoAvisoAdmin, string> = {
  registro: '🆕', intento_app: '📱', matricula: '🪪', pago: '💰', pago_rechazado: '⚠️', factura: '🧾', factura_error: '❗', baja: '👋', sello: '🔒', seguridad: '🛡️',
};

/**
 * Avisos para los administradores de la plataforma: notificación push, bandeja del portal y mail.
 * Nunca frena la operación que lo dispara (todo con catch).
 */
@Injectable()
export class AvisosAdminService {
  private readonly logger = new Logger('AvisosAdmin');
  constructor(private db: DatabaseService, private email: EmailService, private push: PushNotificationService) {}

  avisar(tipo: TipoAvisoAdmin, titulo: string, cuerpo: string, opts: { mail?: boolean } = {}) {
    setImmediate(() => this.enviar(tipo, titulo, cuerpo, opts.mail !== false).catch((e) => this.logger.warn(`Aviso ${tipo}: ${e.message}`)));
  }

  private async enviar(tipo: TipoAvisoAdmin, titulo: string, cuerpo: string, mail: boolean) {
    const admins = await this.db.queryMany<{ id: string; email: string }>(
      `SELECT id, email FROM doctors WHERE is_platform_admin = true AND is_active = true`);
    const t = `${ICONO[tipo]} ${titulo}`.slice(0, 120);
    for (const a of admins) {
      await this.db.query(
        `INSERT INTO inbox_notifications (recipient_type, recipient_id, title, body, category, data) VALUES ('doctor', $1, $2, $3, 'admin', $4)`,
        [a.id, t, cuerpo.slice(0, 500), JSON.stringify({ link: '/portal', tipo })]).catch(() => {});
      this.push.sendToDoctor(a.id, { title: t, body: cuerpo.slice(0, 180), data: { type: 'admin', tipo }, sound: 'default' }).catch(() => {});
      if (mail && a.email) {
        await this.email.send({ to: a.email, subject: `[TusRecetasMed] ${t}`,
          html: `<p>${cuerpo.replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p><p><a href="https://tusrecetasmed.com/portal">Abrir el panel</a></p>` }).catch(() => false);
      }
    }
  }
}
