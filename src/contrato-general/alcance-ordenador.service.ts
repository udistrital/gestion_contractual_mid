import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import {
  validarRespuestaAutenticada,
} from '../services/respuesta-servicio';
import { TercerosCrudService } from '../services/terceros-crud.service';
import { aQueryCrud } from '../utils/query-crud.utils';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';
import { AutorizacionUnidadService } from './autorizacion-unidad.service';

export const ROL_ORDENADOR = 'ORDENADOR_DEL_GASTO';

// El ordenador no tiene rol de jefe ni de abogado: con uno de estos no es ordenador.
const ROLES_GESTION: ReadonlyArray<string> = [
  'JEFE_CONTRATACION_RECTOR',
  'JEFE_CONTRATACION_IDEXUD',
  'ABOGADO_CONTRATACION_RECTOR',
  'ABOGADO_CONTRATACION_IDEXUD',
];

interface IdentificacionTercero {
  Tercero?: { Id?: number };
  Identificacion?: { Numero?: string | number };
}

/** Tercero del ordenador vigente (el activo más reciente) entre los de un contrato. */
export const terceroOrdenadorVigente = (ordenadores: any): number | null => {
  const [vigente] = (Array.isArray(ordenadores) ? ordenadores : [])
    .filter((o) => o?.activo)
    .sort((a, b) => Number(b.id) - Number(a.id));
  return Number(vigente?.tercero_id) || null;
};

/** El ordenador del gasto consulta los contratos de Rectoría enviados a firma y solo firma o rechaza los suyos. */
@Injectable()
export class AlcanceOrdenadorService {
  private readonly logger = new Logger(AlcanceOrdenadorService.name);

  constructor(
    private readonly autorizacion: AutorizacionUnidadService,
    private readonly tercerosCrud: TercerosCrudService,
    private readonly gestionContractualCrud: GestionContractualCrudService,
  ) {}

  /**
   * Tercero del ordenador que consulta, o `null` si el usuario no es ordenador. El rol y el
   * documento salen del token. Si no se identifica el tercero lanza un error: nunca se responde el
   * listado general.
   */
  async resolverTercero(authorization?: string): Promise<number | null> {
    const { roles, documento, rolesCompletos } =
      await this.autorizacion.obtenerIdentidadUsuario(authorization);

    if (!roles.includes(ROL_ORDENADOR)) {
      // Sin todos los roles no se puede descartar que el usuario sea ordenador.
      if (
        !rolesCompletos &&
        !roles.some((rol) => ROLES_GESTION.includes(rol))
      ) {
        throw this.error(
          HttpStatus.BAD_GATEWAY,
          'No fue posible consultar los roles del usuario',
        );
      }
      return null;
    }

    return this.consultarTercero(documento);
  }

  /** 403 si el usuario no es el ordenador vigente del contrato (p. ej. es de otro). */
  async validarOrdenadorDelContrato(
    contratoId: number,
    documento: string | null,
  ): Promise<void> {
    const terceroId = await this.consultarTercero(documento);
    const respuesta = validarRespuestaAutenticada(
      await this.gestionContractualCrud.get<{ Data: any[] }>(
        RECURSOS_CRUD.ordenador,
        {
          params: {
            ...aQueryCrud({ contrato_general_id: contratoId, activo: true }),
            limit: 0,
          },
          reintentos: true,
        },
      ),
    );
    if (terceroOrdenadorVigente(respuesta?.Data) !== terceroId) {
      throw this.error(
        HttpStatus.FORBIDDEN,
        'Solo el ordenador del gasto asignado al contrato puede realizar esta acción',
      );
    }
  }

  private async consultarTercero(documento: string | null): Promise<number> {
    if (!documento) throw this.terceroNoIdentificado();

    // El mismo recurso con el que ordenador_supervisor_mid obtiene el tercero_id
    // que se guarda en el contrato.
    const respuesta = await this.tercerosCrud.get<IdentificacionTercero[]>(
      'tercero/identificacion',
      { params: { query: documento }, reintentos: true },
    );
    if (respuesta.error !== null && respuesta.status !== HttpStatus.NOT_FOUND) {
      throw this.error(
        HttpStatus.BAD_GATEWAY,
        'No fue posible consultar el tercero del usuario',
      );
    }

    const registros = Array.isArray(respuesta.data) ? respuesta.data : [];
    const propio = registros.find(
      (registro) =>
        String(registro?.Identificacion?.Numero ?? '').trim() === documento,
    );
    const terceroId = Number(propio?.Tercero?.Id);
    if (!Number.isInteger(terceroId) || terceroId <= 0) {
      throw this.terceroNoIdentificado();
    }
    return terceroId;
  }

  private terceroNoIdentificado(): HttpException {
    this.logger.warn('No se identificó el tercero del ordenador autenticado');
    return this.error(
      HttpStatus.FORBIDDEN,
      'No se identificó el tercero de su usuario como ordenador del gasto',
    );
  }

  private error(status: HttpStatus, mensaje: string): HttpException {
    return new HttpException(
      { Success: false, Status: status, Message: mensaje, Data: null },
      status,
    );
  }
}
