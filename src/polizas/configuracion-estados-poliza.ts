import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CODIGOS_ESTADO_POLIZA,
  CodigoEstadoPoliza,
} from './maquina-estados-poliza';

/**
 * Los estados de la póliza y el tipo de documento del acta aún no existen en Parámetros
 * (#447): sus ids se leen de variables de entorno de cada ambiente y no se fijan en el
 * código. Si falta una, las operaciones del flujo responden 500 con el nombre de la variable.
 */
export const VARIABLES_ESTADO_POLIZA: Record<CodigoEstadoPoliza, string> = {
  POR_REGISTRAR_ACTA: 'POLIZA_ESTADO_POR_REGISTRAR_ACTA_ID',
  REGISTRADA: 'POLIZA_ESTADO_REGISTRADA_ID',
  EN_REVISION_JEFE: 'POLIZA_ESTADO_EN_REVISION_JEFE_ID',
  ACTA_APROBADA_JEFE: 'POLIZA_ESTADO_ACTA_APROBADA_JEFE_ID',
  EN_REVISION_SUPERVISOR: 'POLIZA_ESTADO_EN_REVISION_SUPERVISOR_ID',
  ACTA_APROBADA_SUPERVISOR: 'POLIZA_ESTADO_ACTA_APROBADA_SUPERVISOR_ID',
  RECHAZADA: 'POLIZA_ESTADO_RECHAZADA_ID',
};

export const VARIABLE_TIPO_DOCUMENTO_ACTA_POLIZA =
  'POLIZA_TIPO_DOCUMENTO_ACTA_ID';

/** Rol del supervisor que revisa el acta: aún no está definido (#447). */
export const VARIABLE_ROL_SUPERVISOR_POLIZA = 'POLIZA_ROL_SUPERVISOR';

export type IdsEstadoPoliza = Record<CodigoEstadoPoliza, number>;

function leerId(config: ConfigService, variable: string): number | null {
  const valor = String(config.get(variable) ?? '').trim();
  return /^[1-9]\d{0,9}$/.test(valor) ? Number(valor) : null;
}

function errorConfiguracion(
  variables: string[],
  detalle: string,
): HttpException {
  const lista = variables.join(', ');
  return new HttpException(
    {
      Success: false,
      Status: HttpStatus.INTERNAL_SERVER_ERROR,
      Message:
        `Configuración incompleta del flujo de pólizas: ${detalle} ` +
        `(variable${variables.length > 1 ? 's' : ''} ${lista})`,
      Data: null,
    },
    HttpStatus.INTERNAL_SERVER_ERROR,
  );
}

/** Ids de los estados de la póliza; lanza 500 si alguno falta, no es entero o se repite. */
export function leerIdsEstadoPoliza(config: ConfigService): IdsEstadoPoliza {
  const ids = {} as IdsEstadoPoliza;
  const faltantes: string[] = [];
  CODIGOS_ESTADO_POLIZA.forEach((codigo) => {
    const id = leerId(config, VARIABLES_ESTADO_POLIZA[codigo]);
    if (id === null) faltantes.push(VARIABLES_ESTADO_POLIZA[codigo]);
    ids[codigo] = id;
  });
  if (faltantes.length > 0) {
    throw errorConfiguracion(
      faltantes,
      'configure el id del estado en Parámetros como entero positivo',
    );
  }

  const repetidas = CODIGOS_ESTADO_POLIZA.filter(
    (codigo) =>
      CODIGOS_ESTADO_POLIZA.filter((otro) => ids[otro] === ids[codigo]).length >
      1,
  ).map((codigo) => VARIABLES_ESTADO_POLIZA[codigo]);
  if (repetidas.length > 0) {
    throw errorConfiguracion(
      repetidas,
      'cada estado debe tener un id distinto',
    );
  }
  return ids;
}

/** Id del tipo de documento del acta de aprobación de póliza; 500 si falta. */
export function leerTipoDocumentoActaPoliza(config: ConfigService): number {
  const id = leerId(config, VARIABLE_TIPO_DOCUMENTO_ACTA_POLIZA);
  if (id === null) {
    throw errorConfiguracion(
      [VARIABLE_TIPO_DOCUMENTO_ACTA_POLIZA],
      'configure el id del tipo de documento del acta como entero positivo',
    );
  }
  return id;
}

/** Código del estado a partir de su id, o `null` si el id no es de este flujo. */
export function codigoEstadoPoliza(
  ids: IdsEstadoPoliza,
  estadoParametroId: number,
): CodigoEstadoPoliza | null {
  return (
    CODIGOS_ESTADO_POLIZA.find((codigo) => ids[codigo] === estadoParametroId) ??
    null
  );
}

/** Rol del supervisor, o `null` si la variable no está configurada. */
export function leerRolSupervisorPoliza(config: ConfigService): string | null {
  const valor = String(config.get(VARIABLE_ROL_SUPERVISOR_POLIZA) ?? '').trim();
  return valor || null;
}

export const MENSAJE_SUPERVISOR_DESHABILITADO =
  'La aprobación del supervisor aún no está habilitada';

/**
 * Rol del supervisor. Sin `POLIZA_ROL_SUPERVISOR` el paso del supervisor está deshabilitado a
 * propósito (se habilita en el siguiente sprint, #447): sus acciones responden 403 y el
 * flujo llega hasta EN_REVISION_SUPERVISOR.
 */
export function exigirRolSupervisorPoliza(config: ConfigService): string {
  const rol = leerRolSupervisorPoliza(config);
  if (!rol) {
    throw new HttpException(
      {
        Success: false,
        Status: HttpStatus.FORBIDDEN,
        Message: MENSAJE_SUPERVISOR_DESHABILITADO,
        Data: null,
      },
      HttpStatus.FORBIDDEN,
    );
  }
  return rol;
}
