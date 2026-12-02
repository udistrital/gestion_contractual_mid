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
    // Sin la variable el MID no arranca, como con createAxiosInstance.
    if (!configService.get<string>('PARAMETROS_CRUD_SERVICE')) {
      throw new Error('Configuración faltante para PARAMETROS_CRUD_SERVICE');
    }
  }

  get<T = any>(endpoint: string, opciones: OpcionesSolicitud = {}) {
    return this.solicitar<T>('get', endpoint, opciones);
  }
}
