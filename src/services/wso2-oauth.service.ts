import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { normalizarBase } from '../utils/url.utils';
import { OpcionesSolicitud, ServicioHttpBase } from './servicio-http.base';

const WSO2_OAUTH_POR_DEFECTO =
  'https://autenticacion.portaloas.udistrital.edu.co/oauth2';

export interface Wso2UserInfoResponse {
  sub?: string;
  email?: string;
  role?: string | string[];
  roles?: string | string[];
  [clave: string]: unknown;
}

@Injectable()
export class Wso2OauthService extends ServicioHttpBase {
  constructor(configService: ConfigService) {
    super(configService, {
      claveEntorno: 'WSO2_OAUTH_SERVICE',
      nombre: 'autenticación WSO2',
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
    return normalizarBase(WSO2_OAUTH_POR_DEFECTO);
  }

  obtenerUserInfo(
    authorization: string,
    opciones: OpcionesSolicitud = {},
  ) {
    return this.solicitar<Wso2UserInfoResponse>('get', 'userinfo', {
      ...opciones,
      headers: {
        ...opciones.headers,
        Authorization: authorization,
      },
    });
  }
}
