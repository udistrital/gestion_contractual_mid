import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MetodoHttp,
  OpcionesSolicitud,
  RespuestaServicio,
  ServicioHttpBase,
} from './servicio-http.base';

@Injectable()
export class GestionContractualCrudService extends ServicioHttpBase {
  constructor(configService: ConfigService) {
    super(configService, {
      claveEntorno: 'GESTION_CONTRACTUAL_CRUD_SERVICE',
      nombre: 'gestión contractual',
      version: 'v1',
      timeout: 5000,
      // El CRUD recibe el token del usuario para su auditoría (#439).
      reenviaToken: true,
    });
    // Sin la variable el MID no arranca, como con createAxiosInstance.
    if (!configService.get<string>('GESTION_CONTRACTUAL_CRUD_SERVICE')) {
      throw new Error(
        'Configuración faltante para GESTION_CONTRACTUAL_CRUD_SERVICE',
      );
    }
  }

  // Base con versión y barra final, para el serverless de cargue masivo, que
  // llama al CRUD por su cuenta con service + endpoint.
  urlBase(): string {
    return `${this.baseUrl()}/`;
  }

  get<T = any>(endpoint: string, opciones: OpcionesSolicitud = {}) {
    return this.solicitar<T>('get', endpoint, opciones);
  }

  post<T = any>(
    endpoint: string,
    payload: any,
    opciones: OpcionesSolicitud = {},
  ) {
    return this.solicitar<T>('post', endpoint, { ...opciones, payload });
  }

  put<T = any>(
    endpoint: string,
    payload: any,
    opciones: OpcionesSolicitud = {},
  ) {
    return this.solicitar<T>('put', endpoint, { ...opciones, payload });
  }

  delete<T = any>(endpoint: string, opciones: OpcionesSolicitud = {}) {
    return this.solicitar<T>('delete', endpoint, opciones);
  }

  // Petición con el método indicado, para polizas, que reenvía al CRUD lo
  // que recibe.
  enviar<T = any>(
    metodo: MetodoHttp,
    endpoint: string,
    opciones: OpcionesSolicitud = {},
  ): Promise<RespuestaServicio<T>> {
    return this.solicitar<T>(metodo, endpoint, opciones);
  }
}
