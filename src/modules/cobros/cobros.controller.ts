import { Body, Controller, Get, Param, Post, Put, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { CobrosService, CobroDto } from './cobros.service';
import { SeguimientoService } from '../seguimiento/seguimiento.service';
import { CurrentUser, OrgId } from '../../common/decorators/current-user.decorator';
import { AuthUser } from '../../common/guards/auth.guard';

/** Cobro de consultas particulares y comprobante para reintegro */
@Controller('api/v1/cobros')
export class CobrosController {
  constructor(private s: CobrosService, private seg: SeguimientoService) {}

  private async medico(orgId: string, u: AuthUser, pedido?: string) {
    const visibles = await this.seg.medicosVisibles(orgId, u.doctorId, u.userType);
    if (u.userType === 'doctor') return { doctorId: u.doctorId, visibles };
    return { doctorId: pedido && visibles.includes(pedido) ? pedido : visibles[0], visibles };
  }

  @Get('fiscales')
  async fiscales(@OrgId() orgId: string, @CurrentUser() u: AuthUser, @Query('doctorId') d?: string) {
    return this.s.datosFiscales((await this.medico(orgId, u, d)).doctorId);
  }

  @Put('fiscales')
  guardarFiscales(@CurrentUser() u: AuthUser, @Body() b: any) { return this.s.guardarFiscales(u.doctorId, b || {}); }

  /** GET /cobros/borrador?appointmentId=…|patientId=… — datos para precargar */
  @Get('borrador')
  async borrador(@OrgId() orgId: string, @CurrentUser() u: AuthUser, @Query('patientId') p?: string, @Query('appointmentId') a?: string, @Query('doctorId') d?: string) {
    return this.s.borrador(orgId, (await this.medico(orgId, u, d)).doctorId, p, a);
  }

  @Get()
  async listar(@OrgId() orgId: string, @CurrentUser() u: AuthUser, @Query() q: any) {
    return this.s.listar(orgId, (await this.medico(orgId, u)).visibles, q || {});
  }

  @Post()
  async crear(@OrgId() orgId: string, @CurrentUser() u: AuthUser, @Body() b: CobroDto & { doctorId?: string }) {
    return this.s.crear(orgId, u.doctorId, (await this.medico(orgId, u, b?.doctorId)).doctorId, b || {});
  }

  @Put(':id/factura')
  factura(@OrgId() orgId: string, @Param('id') id: string, @Body() b: any) { return this.s.actualizarFactura(orgId, id, b || {}); }

  @Post(':id/anular')
  anular(@OrgId() orgId: string, @Param('id') id: string) { return this.s.anular(orgId, id); }

  @Get(':id/pdf')
  async pdf(@OrgId() orgId: string, @Param('id') id: string, @Res() res: Response) {
    const { buffer, filename } = await this.s.pdf(orgId, id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Content-Length': buffer.length });
    res.end(buffer);
  }
}
