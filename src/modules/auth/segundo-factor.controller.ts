import { Body, Controller, Get, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { DoctorId } from '../../common/decorators/current-user.decorator';
import { StrictThrottle } from '../../common/decorators/throttle.decorator';
import { SegundoFactorService } from './segundo-factor.service';

import { ipReal } from '../../common/guards/ip-throttler.guard';

/** IP del cliente para el registro de actividad (la misma regla que el límite de intentos) */
export const ipDe = (req: Request) => ipReal(req) || undefined;

@Controller('api/v1/segundo-factor')
export class SegundoFactorController {
  constructor(private sf: SegundoFactorService) {}

  @Get()
  estado(@DoctorId() doctorId: string, @Headers('x-segundo-factor') sesion?: string) {
    return this.sf.estado(doctorId, sesion);
  }

  @Post('codigo')
  @HttpCode(200)
  @StrictThrottle()
  codigo(@DoctorId() doctorId: string, @Req() req: Request) {
    return this.sf.enviarCodigo(doctorId, ipDe(req));
  }

  @Post('verificar')
  @HttpCode(200)
  @StrictThrottle()
  verificar(@DoctorId() doctorId: string, @Body('codigo') codigo: string, @Req() req: Request) {
    return this.sf.verificar(doctorId, codigo, ipDe(req));
  }

  @Post('cerrar')
  @HttpCode(200)
  cerrar(@DoctorId() doctorId: string, @Headers('x-segundo-factor') sesion?: string) {
    return this.sf.cerrar(doctorId, sesion);
  }

  @Post('totp/iniciar')
  @HttpCode(200)
  iniciarTotp(@DoctorId() doctorId: string) {
    return this.sf.iniciarTotp(doctorId);
  }

  @Post('totp/activar')
  @HttpCode(200)
  @StrictThrottle()
  activarTotp(@DoctorId() doctorId: string, @Body('codigo') codigo: string, @Req() req: Request) {
    return this.sf.activarTotp(doctorId, codigo, ipDe(req));
  }

  @Post('totp/desactivar')
  @HttpCode(200)
  @StrictThrottle()
  desactivarTotp(@DoctorId() doctorId: string, @Body('codigo') codigo: string, @Req() req: Request) {
    return this.sf.desactivarTotp(doctorId, codigo, ipDe(req));
  }
}
