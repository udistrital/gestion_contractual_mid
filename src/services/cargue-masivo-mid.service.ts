import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OpcionesSolicitud, ServicioHttpBase } from './servicio-http.base';

@Injectable()
export class CargueMasivoMidService extends ServicioHttpBase {
  constructor(configService: ConfigService) {
    super(configService, {
      claveEntorno: 'CARGUE_MASIVO_MID_SERVERLESS',
      nombre: 'cargue masivo',
    });
  }

  post<T = any>(
    endpoint: string,
    payload: any,
    opciones: OpcionesSolicitud = {},
  ) {
    return this.solicitar<T>('post', endpoint, { ...opciones, payload });
  }
}
