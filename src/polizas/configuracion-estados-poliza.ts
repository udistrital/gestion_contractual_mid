import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CODIGOS_ESTADO_POLIZA,
  CodigoEstadoPoliza,
} from './maquina-estados-poliza';

export const VARIABLES_ESTADO_POLIZA: Record<CodigoEstadoPoliza, string> = {
  POR_REGISTRAR_ACTA: 'POLIZA_ESTADO_POR_REGISTRAR_ACTA_ID',
  ACTA_REGISTRADA: 'POLIZA_ESTADO_ACTA_REGISTRADA_ID',
  EN_REVISION_JEFE: 'POLIZA_ESTADO_EN_REVISION_JEFE_ID',
  ACTA_APROBADA_JEFE: 'POLIZA_ESTADO_ACTA_APROBADA_JEFE_ID',
  EN_REVISION_SUPERVISOR: 'POLIZA_ESTADO_EN_REVISION_SUPERVISOR_ID',
  ACTA_APROBADA_SUPERVISOR: 'POLIZA_ESTADO_ACTA_APROBADA_SUPERVISOR_ID',
  RECHAZADA: 'POLIZA_ESTADO_RECHAZADA_ID',
};

export const VARIABLE_TIPO_DOCUMENTO_ACTA_POLIZA =
  'POLIZA_TIPO_DOCUMENTO_ACTA_ID';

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

export function codigoEstadoPoliza(
  ids: IdsEstadoPoliza,
  estadoParametroId: number,
): CodigoEstadoPoliza | null {
  return (
    CODIGOS_ESTADO_POLIZA.find((codigo) => ids[codigo] === estadoParametroId) ??
    null
  );
}

export function leerRolSupervisorPoliza(config: ConfigService): string | null {
  const valor = String(config.get(VARIABLE_ROL_SUPERVISOR_POLIZA) ?? '').trim();
  return valor || null;
}

export const MENSAJE_SUPERVISOR_DESHABILITADO =
  'La aprobación del supervisor aún no está habilitada';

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
