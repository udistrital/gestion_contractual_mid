import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { normalizarBase } from '../utils/url.utils';
import { OpcionesSolicitud, ServicioHttpBase } from './servicio-http.base';

const AUTENTICACION_MID_POR_DEFECTO =
  'https://autenticacion.portaloas.udistrital.edu.co/apioas/autenticacion_mid';

export interface AutenticacionMidRolResponse {
  role?: string[];
  documento?: string;
  email?: string;
  [clave: string]: unknown;
}

@Injectable()
export class AutenticacionMidService extends ServicioHttpBase {
  constructor(configService: ConfigService) {
    super(configService, {
      claveEntorno: 'AUTENTICACION_MID_SERVICE',
      nombre: 'autenticación MID',
      version: 'v1',
      timeout: 5000,
    });
  }

  protected override baseUrl(): string {
    const configurada = this.configService.get<string>(
      this.configuracion.claveEntorno,
    );
    if (configurada && configurada.trim()) {
      return super.baseUrl();
    }
    return normalizarBase(
      AUTENTICACION_MID_POR_DEFECTO,
      this.configuracion.version,
    );
  }

  obtenerRolesUsuario(
    email: string,
    authorization: string,
    opciones: OpcionesSolicitud = {},
  ) {
    return this.solicitar<AutenticacionMidRolResponse>('post', 'token/userRol', {
      ...opciones,
      payload: { user: email },
      headers: {
        ...opciones.headers,
        Authorization: authorization,
      },
    });
  }
}
