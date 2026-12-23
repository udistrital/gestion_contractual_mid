import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { AutenticacionMidService } from '../services/autenticacion-mid.service';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import {
  ErrorServicio,
  NoAutorizadoException,
  validarRespuesta,
} from '../services/respuesta-servicio';
import { Wso2OauthService } from '../services/wso2-oauth.service';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';

/** Documento como texto, sin espacios; vacío si no hay valor. */
export function normalizarDocumento(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  return String(valor).replace(/\s+/g, '');
}

/** Resultado de comparar al usuario del token con el supervisor principal del contrato. */
export interface VerificacionSupervisor {
  esPrincipal: boolean;
  /** Id en supervisor_contrato del principal, si el usuario lo es. */
  supervisorId?: number;
  /** Si no lo es: status y mensaje de la respuesta (403, 422, 401 o 502). */
  status?: number;
  mensaje?: string;
}

/**
 * Supervisor principal del contrato (#447): el supervisor activo con menor id, porque el
 * instructivo de usuario indica que el primero que se agrega es el principal y quien
 * aprueba. Se compara su documento con el que autenticacion_mid devuelve para el token;
 * nunca con un dato del cuerpo.
 *
 * Códigos: 403 si el usuario no es el principal (o el token no trae documento), 422 si el
 * contrato no tiene supervisor activo o el principal no tiene documento, 401 si el token
 * no es válido y 502 si falla gestion_contractual_crud, WSO2 o autenticacion_mid.
 */
@Injectable()
export class SupervisorPrincipalService {
  private readonly logger = new Logger(SupervisorPrincipalService.name);

  constructor(
    private readonly crud: GestionContractualCrudService,
    private readonly wso2Oauth: Wso2OauthService,
    private readonly autenticacionMid: AutenticacionMidService,
  ) {}

  /** Lanza la excepción que corresponda si el usuario no es el supervisor principal. */
  async exigirPrincipal(
    contratoId: number,
    authorization: string | undefined,
  ): Promise<void> {
    const resultado = await this.verificar(contratoId, authorization);
    if (!resultado.esPrincipal) {
      throw this.error(resultado.status, resultado.mensaje);
    }
  }

  async verificar(
    contratoId: number,
    authorization: string | undefined,
  ): Promise<VerificacionSupervisor> {
    try {
      const principal = await this.leerPrincipal(contratoId);
      const documentoUsuario = await this.documentoDelToken(authorization);
      if (!documentoUsuario) {
        return this.no(
          HttpStatus.FORBIDDEN,
          'No fue posible identificar el documento de su usuario para verificar que sea el supervisor principal del contrato',
        );
      }
      if (documentoUsuario !== principal.documento) {
        return this.no(
          HttpStatus.FORBIDDEN,
          `Solo el supervisor principal del contrato ${contratoId} puede revisar el acta de la póliza`,
        );
      }
      return { esPrincipal: true, supervisorId: principal.id };
    } catch (error) {
      if (error instanceof HttpException) {
        const respuesta = error.getResponse() as any;
        return this.no(error.getStatus(), respuesta?.Message ?? error.message);
      }
      throw error;
    }
  }

  private async leerPrincipal(
    contratoId: number,
  ): Promise<{ id: number; documento: string }> {
    let data: any;
    try {
      data = validarRespuesta(
        await this.crud.get(RECURSOS_CRUD.supervisor, {
          params: {
            query: `contrato_general_id.id:${contratoId},activo:true`,
            sortby: 'id',
            order: 'asc',
            limit: 0,
          },
          reintentos: true,
        }),
      );
    } catch (error) {
      // 401 del CRUD (#439): sale como 401, no como 502.
      if (
        error instanceof ErrorServicio &&
        error.respondio &&
        error.status === HttpStatus.UNAUTHORIZED
      ) {
        throw new NoAutorizadoException('gestion_contractual_crud');
      }
      this.logger.error(
        `No se pudieron consultar los supervisores del contrato ${contratoId}: ${(error as Error)?.message ?? error}`,
      );
      throw this.error(
        HttpStatus.BAD_GATEWAY,
        'No se pudo consultar los supervisores del contrato en gestion_contractual_crud',
      );
    }
    const filas: any[] = Array.isArray(data?.Data)
      ? data.Data
      : Array.isArray(data)
        ? data
        : [];
    // Se ordena aquí también: no se depende del orden que devuelva el CRUD.
    const activos = filas
      .filter(
        (s) => Number.isInteger(Number(s?.id)) && s?.id && s.activo !== false,
      )
      .sort((a, b) => Number(a.id) - Number(b.id));
    const principal = activos[0];
    if (!principal) {
      throw this.error(
        HttpStatus.UNPROCESSABLE_ENTITY,
        `El contrato ${contratoId} no tiene un supervisor activo`,
      );
    }
    const documento = normalizarDocumento(principal.documento);
    if (!documento) {
      throw this.error(
        HttpStatus.UNPROCESSABLE_ENTITY,
        `El supervisor principal del contrato ${contratoId} no tiene documento registrado`,
      );
    }
    return { id: Number(principal.id), documento };
  }

  /** Documento que autenticacion_mid devuelve para el usuario del token. */
  private async documentoDelToken(
    authorization: string | undefined,
  ): Promise<string> {
    const match = /^Bearer\s+(.+)$/i.exec(authorization?.trim() ?? '');
    if (!match || !match[1].trim()) {
      throw this.error(
        HttpStatus.UNAUTHORIZED,
        'Token de autorización requerido',
      );
    }
    const header = `Bearer ${match[1].trim()}`;

    const userInfo = await this.wso2Oauth.obtenerUserInfo(header);
    if (userInfo.status === 401 || userInfo.status === 403) {
      throw this.error(
        HttpStatus.UNAUTHORIZED,
        'Token de acceso inválido o expirado',
      );
    }
    if (userInfo.error || !userInfo.data) {
      throw this.error(
        HttpStatus.BAD_GATEWAY,
        'No fue posible validar la sesión del usuario',
      );
    }
    const email = [userInfo.data.email, userInfo.data.sub].find(
      (v): v is string => typeof v === 'string' && v.trim().length > 0,
    );
    if (!email) return '';

    const respuesta = await this.autenticacionMid.obtenerRolesUsuario(
      email.trim(),
      header,
    );
    if (respuesta.error || !respuesta.data) {
      this.logger.error(
        `Fallo al consultar el documento en autenticacion_mid (status=${respuesta.status})`,
      );
      throw this.error(
        HttpStatus.BAD_GATEWAY,
        'No fue posible consultar el documento del usuario en autenticacion_mid',
      );
    }
    return normalizarDocumento(respuesta.data.documento);
  }

  private no(status: number, mensaje: string): VerificacionSupervisor {
    return { esPrincipal: false, status, mensaje };
  }

  private error(status: number, mensaje: string): HttpException {
    return new HttpException(
      { Success: false, Status: status, Message: mensaje, Data: null },
      status,
    );
  }
}
