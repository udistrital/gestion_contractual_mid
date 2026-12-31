import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { environment } from 'src/environments/environment';
import { AutenticacionMidService } from '../services/autenticacion-mid.service';
import { Wso2OauthService } from '../services/wso2-oauth.service';

const ROLES_JEFE: ReadonlyArray<string> = [
  'JEFE_CONTRATACION_RECTOR',
  'JEFE_CONTRATACION_IDEXUD',
];

const UNIDAD_POR_ROL_ABOGADO: ReadonlyArray<{ rol: string; unidadId: number }> =
  [
    {
      rol: 'ABOGADO_CONTRATACION_RECTOR',
      unidadId: environment.UNIDADES_EJECUTORAS.RECTORIA,
    },
    {
      rol: 'ABOGADO_CONTRATACION_IDEXUD',
      unidadId: environment.UNIDADES_EJECUTORAS.IDEXUD,
    },
  ];

export interface PermisosUnidadUsuario {
  esJefe: boolean;
  unidadesPermitidas: number[];
  roles: string[];
  autoriza(unidadEjecutoraId: number): boolean;
}

export interface IdentidadUsuario {
  roles: string[];
  documento: string | null;
  /** `false` si autenticacion_mid no respondió y solo se tienen los roles de WSO2. */
  rolesCompletos: boolean;
}

@Injectable()
export class AutorizacionUnidadService {
  private readonly logger = new Logger(AutorizacionUnidadService.name);

  constructor(
    private readonly wso2Oauth: Wso2OauthService,
    private readonly autenticacionMid: AutenticacionMidService,
  ) { }

  async obtenerPermisosUnidad(
    authorization?: string,
  ): Promise<PermisosUnidadUsuario> {
    const header = this.validarHeaderBearer(authorization);
    const roles = await this.obtenerRolesAutenticados(header);

    const esJefe = roles.some((rol) => ROLES_JEFE.includes(rol));
    const unidadesPermitidas = Array.from(
      new Set(
        UNIDAD_POR_ROL_ABOGADO.filter(({ rol }) => roles.includes(rol)).map(
          ({ unidadId }) => unidadId,
        ),
      ),
    );

    if (!esJefe && unidadesPermitidas.length === 0) {
      throw this.prohibido(
        'Su usuario no tiene una unidad ejecutora autorizada para registrar contratos',
      );
    }

    return {
      esJefe,
      unidadesPermitidas,
      roles,
      autoriza: (unidadEjecutoraId: number) =>
        esJefe || unidadesPermitidas.includes(Number(unidadEjecutoraId)),
    };
  }

  /** Roles del usuario según su token, sin exigir una unidad ejecutora. */
  async obtenerRolesUsuario(authorization?: string): Promise<string[]> {
    return this.obtenerRolesAutenticados(
      this.validarHeaderBearer(authorization),
    );
  }

  /** Roles y documento del usuario según su token. */
  async obtenerIdentidadUsuario(
    authorization?: string,
  ): Promise<IdentidadUsuario> {
    return this.obtenerIdentidad(this.validarHeaderBearer(authorization));
  }

  async validarUnidadAutorizada(
    authorization: string | undefined,
    unidadEjecutoraId: number,
  ): Promise<PermisosUnidadUsuario> {
    const permisos = await this.obtenerPermisosUnidad(authorization);
    if (!permisos.autoriza(unidadEjecutoraId)) {
      throw this.prohibido(
        'No tiene permisos para operar contratos en la unidad ejecutora indicada',
      );
    }
    return permisos;
  }

  private validarHeaderBearer(authorization?: string): string {
    const valor = authorization?.trim() ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(valor);
    if (!match || !match[1].trim()) {
      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.UNAUTHORIZED,
          Message: 'Token de autorización requerido',
          Data: null,
        },
        HttpStatus.UNAUTHORIZED,
      );
    }
    return `Bearer ${match[1].trim()}`;
  }

  private async obtenerRolesAutenticados(
    authorization: string,
  ): Promise<string[]> {
    return (await this.obtenerIdentidad(authorization)).roles;
  }

  private async obtenerIdentidad(
    authorization: string,
  ): Promise<IdentidadUsuario> {
    const userInfo = await this.wso2Oauth.obtenerUserInfo(authorization);

    if (userInfo.status === 401 || userInfo.status === 403) {
      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.UNAUTHORIZED,
          Message: 'Token de acceso inválido o expirado',
          Data: null,
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (userInfo.error || !userInfo.data) {
      this.logger.error(
        `Fallo al validar token en WSO2 userinfo (status=${userInfo.status})`,
      );
      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.BAD_GATEWAY,
          Message: 'No fue posible validar la sesión del usuario',
          Data: null,
        },
        HttpStatus.BAD_GATEWAY,
      );
    }

    const rolesWso2 = [
      ...this.extraerRoles(userInfo.data.role),
      ...this.extraerRoles(userInfo.data.roles),
    ];

    const email =
      typeof userInfo.data.email === 'string' && userInfo.data.email.trim()
        ? userInfo.data.email.trim()
        : typeof userInfo.data.sub === 'string' && userInfo.data.sub.trim()
          ? userInfo.data.sub.trim()
          : '';

    let rolesMid: string[] = [];
    let documento = userInfo.data.documento;
    let rolesCompletos = false;
    if (email) {
      const respRoles = await this.autenticacionMid.obtenerRolesUsuario(
        email,
        authorization,
      );
      if (!respRoles.error && respRoles.data) {
        rolesMid = this.extraerRoles(respRoles.data.role);
        documento = respRoles.data.documento || documento;
        rolesCompletos = true;
      } else if (rolesWso2.length === 0) {
        this.logger.error(
          `Fallo al consultar roles en autenticacion_mid (status=${respRoles.status})`,
        );
        throw new HttpException(
          {
            Success: false,
            Status: HttpStatus.BAD_GATEWAY,
            Message: 'No fue posible consultar los roles del usuario',
            Data: null,
          },
          HttpStatus.BAD_GATEWAY,
        );
      }
    }

    return {
      roles: Array.from(new Set([...rolesWso2, ...rolesMid])).filter(
        (rol) => rol.length > 0 && !rol.includes('/'),
      ),
      documento: String(documento ?? '').trim() || null,
      rolesCompletos,
    };
  }

  private extraerRoles(origen: unknown): string[] {
    if (Array.isArray(origen)) {
      return origen
        .filter((item): item is string => typeof item === 'string')
        .map((r) => r.trim())
        .filter(Boolean);
    }
    if (typeof origen === 'string') {
      return origen
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean);
    }
    return [];
  }

  private prohibido(mensaje: string): HttpException {
    return new HttpException(
      {
        Success: false,
        Status: HttpStatus.FORBIDDEN,
        Message: mensaje,
        Data: null,
      },
      HttpStatus.FORBIDDEN,
    );
  }
}
