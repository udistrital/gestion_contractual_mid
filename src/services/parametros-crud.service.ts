import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OpcionesSolicitud, ServicioHttpBase } from './servicio-http.base';

@Injectable()
export class ParametrosCrudService extends ServicioHttpBase {
  constructor(configService: ConfigService) {
    super(configService, {
      claveEntorno: 'PARAMETROS_CRUD_SERVICE',
      nombre: 'parámetros',
      version: 'v1',
      timeout: 5000,
    });
  }

  get<T = any>(endpoint: string, opciones: OpcionesSolicitud = {}) {
    return this.solicitar<T>('get', endpoint, opciones);
  }
}
