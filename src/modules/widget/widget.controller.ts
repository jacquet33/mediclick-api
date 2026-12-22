import { Controller, Delete, Get, Headers, Post, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { DatabaseService } from '../../database/database.service';
import { AppointmentService } from '../appointments/appointment.service';
import { CurrentUser, OrgId } from '../../common/decorators/current-user.decorator';
import { AuthUser, Public } from '../../common/guards/auth.guard';

const hash = (t: string) => createHash('sha256').update(t).digest('hex');

/**
 * Widget de la pantalla de inicio (iPhone / iPad): la app pide un token de solo lectura y el widget
 * lo usa para traer el resumen de la agenda de hoy. Sin datos sensibles: hora, nombre de pila + inicial y estado.
 */
@Controller('api/v1/widget')
export class WidgetController {
  constructor(private db: DatabaseService, private appts: AppointmentService) {}

  /** POST /api/v1/widget/token — crea (o renueva) el token del widget del usuario */
  @Post('token')
  async token(@CurrentUser() user: AuthUser, @OrgId() orgId: string) {
    if (user.userType === 'patient') throw new BadRequestException('El widget es para médicos y secretarías');
    if (!orgId) throw new BadRequestException('Falta el consultorio');
    const token = randomBytes(32).toString('base64url');
    await this.db.query(
      `INSERT INTO widget_tokens (user_id, user_type, organization_id, org_role, token_hash) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE SET user_type = $2, organization_id = $3, org_role = $4, token_hash = $5, created_at = now()`,
      [user.doctorId, user.userType, orgId, user.orgRole || null, hash(token)]);
    return { token };
  }

  /** DELETE /api/v1/widget/token — al cerrar sesión */
  @Delete('token')
  async borrar(@CurrentUser() user: AuthUser) {
    await this.db.query(`DELETE FROM widget_tokens WHERE user_id = $1`, [user.doctorId]);
    return { ok: true };
  }

  /** GET /api/v1/widget/resumen — header x-widget-token */
  @Public()
  @Get('resumen')
  async resumen(@Headers('x-widget-token') token?: string) {
    if (!token || token.length < 20) throw new UnauthorizedException();
    const w = await this.db.queryOne<{ user_id: string; user_type: string; organization_id: string; org_role: string | null }>(
      `UPDATE widget_tokens SET last_used_at = now() WHERE token_hash = $1 RETURNING user_id, user_type, organization_id, org_role`, [hash(token)]);
    if (!w) throw new UnauthorizedException();
    const ids = await this.appts.visibleOrgDoctorIds(w.organization_id, { doctorId: w.user_id, userType: w.user_type, orgRole: w.org_role || undefined });
    const hoy = (await this.db.queryOne<{ f: string; h: string }>(
      `SELECT to_char(now() AT TIME ZONE 'America/Argentina/Buenos_Aires','YYYY-MM-DD') f, to_char(now() AT TIME ZONE 'America/Argentina/Buenos_Aires','HH24:MI') h`))!;
    const filas = await this.db.queryMany<{ hora: string; nombre: string; inicial: string; status: string }>(
      `SELECT to_char(a.start_time,'HH24:MI') hora, p.first_name nombre, left(coalesce(p.last_name,''),1) inicial, a.status::text status
         FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.organization_id = $1 AND a.org_doctor_id = ANY($2::uuid[]) AND a.date = $3::date AND a.status <> 'cancelled'
        ORDER BY a.start_time`, [w.organization_id, ids, hoy.f]);
    const n = (st: string[]) => filas.filter((x) => st.includes(x.status)).length;
    const proximos = filas.filter((x) => x.hora >= hoy.h && !['completed', 'no_show'].includes(x.status) || x.status === 'checked_in')
      .slice(0, 6).map((x) => ({ hora: x.hora, paciente: `${x.nombre}${x.inicial ? ' ' + x.inicial + '.' : ''}`.trim(), estado: x.status }));
    return {
      fecha: hoy.f, actualizado: hoy.h, total: filas.length,
      confirmados: n(['confirmed']), enSala: n(['checked_in', 'in_progress']), atendidos: n(['completed']), pendientes: n(['pending', 'pending_approval', 'pending_payment']),
      proximos,
    };
  }
}
