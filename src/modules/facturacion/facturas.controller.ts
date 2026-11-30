import { Controller, Get, Param, Post, Res } from '@nestjs/common';
import { Response } from 'express';
import { FacturasService } from './facturas.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser } from '../../common/guards/auth.guard';

/** Facturas C de TusRecetasMed por el pago del plan */
@Controller('api/v1/facturas')
export class FacturasController {
  constructor(private s: FacturasService) {}

  @Get()
  mias(@CurrentUser() u: AuthUser) { return this.s.misFacturas(u.doctorId); }

  @Get('admin/estado')
  admin(@CurrentUser() u: AuthUser) { return this.s.admin(u.doctorId); }

  @Post('admin/reintentar')
  reintentar(@CurrentUser() u: AuthUser) { return this.s.reintentar(u.doctorId); }

  @Get(':id/pdf')
  async pdf(@CurrentUser() u: AuthUser, @Param('id') id: string, @Res() res: Response) {
    const { buffer, filename } = await this.s.pdf(id, u.doctorId);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Content-Length': buffer.length });
    res.end(buffer);
  }
}
