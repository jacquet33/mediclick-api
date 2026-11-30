import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { SeguimientoService, CierreConsultaDto } from './seguimiento.service';
import { CurrentUser, OrgId } from '../../common/decorators/current-user.decorator';
import { AuthUser, Public } from '../../common/guards/auth.guard';
import { PublicThrottle, StrictThrottle } from '../../common/decorators/throttle.decorator';

/** Seguimiento post-consulta por WhatsApp (lado del consultorio) */
@Controller('api/v1/seguimiento')
export class SeguimientoController {
  constructor(private s: SeguimientoService) {}

  @Get('config')
  config(@CurrentUser() u: AuthUser) { return this.s.ajustes(u.doctorId); }

  @Put('config')
  guardar(@CurrentUser() u: AuthUser, @Body() b: any) { return this.s.guardarConfig(u.doctorId, b || {}); }

  /** GET /seguimiento/turno/:id — datos para "Cerrar consulta" */
  @Get('turno/:id')
  obtener(@OrgId() orgId: string, @Param('id') id: string) { return this.s.obtener(orgId, id); }

  /** POST /seguimiento/turno/:id — guarda el resumen, finaliza el turno y envía por WhatsApp */
  @Post('turno/:id')
  cerrar(@OrgId() orgId: string, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: CierreConsultaDto) {
    return this.s.cerrar(orgId, u.doctorId, id, b || {});
  }

  @Get('metricas')
  async metricas(@OrgId() orgId: string, @CurrentUser() u: AuthUser, @Query('dias') dias?: string) {
    return this.s.metricas(await this.s.medicosVisibles(orgId, u.doctorId, u.userType), Number(dias || 90));
  }

  @Get('alertas')
  async alertas(@OrgId() orgId: string, @CurrentUser() u: AuthUser) {
    return this.s.alertas(await this.s.medicosVisibles(orgId, u.doctorId, u.userType));
  }

  @Post('alertas/:id/revisado')
  async revisado(@OrgId() orgId: string, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.s.revisado(await this.s.medicosVisibles(orgId, u.doctorId, u.userType), id);
  }

  @Get('admin')
  admin(@CurrentUser() u: AuthUser) { return this.s.metricasAdmin(u.doctorId); }
}

/** Resumen de la consulta que abre el paciente desde el WhatsApp */
@Public()
@Controller('api/v1/public/consulta')
export class SeguimientoPublicoController {
  constructor(private s: SeguimientoService) {}

  @PublicThrottle()
  @Get(':token')
  info(@Param('token') token: string) { return this.s.publicoInfo(token); }

  @StrictThrottle()
  @Post(':token/ver')
  ver(@Param('token') token: string, @Body() b: { digitos?: string }) { return this.s.publicoVer(token, String(b?.digitos || '')); }
}
