import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OpcionesSolicitud, ServicioHttpBase } from './servicio-http.base';

@Injectable()
export class OrdenadorSupervisorMidService extends ServicioHttpBase {
  constructor(configService: ConfigService) {
    super(configService, {
      claveEntorno: 'ORDENADOR_SUPERVISOR_MID_SERVICE',
      nombre: 'ordenadores y supervisores',
      version: 'v1',
      timeout: 5000,
    });
    // Sin la variable el MID no arranca, como con createAxiosInstance.
    if (!configService.get<string>('ORDENADOR_SUPERVISOR_MID_SERVICE')) {
      throw new Error(
        'Configuración faltante para ORDENADOR_SUPERVISOR_MID_SERVICE',
      );
    }
  }

  get<T = any>(endpoint: string, opciones: OpcionesSolicitud = {}) {
    return this.solicitar<T>('get', endpoint, opciones);
  }
}

