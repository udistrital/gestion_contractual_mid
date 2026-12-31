import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import {
  validarRespuestaAutenticada,
} from '../services/respuesta-servicio';
import { TercerosCrudService } from '../services/terceros-crud.service';
import { aQueryCrud } from '../utils/query-crud.utils';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';
import { environment } from 'src/environments/environment';
import {
  AutorizacionUnidadService,
  IdentidadUsuario,
} from './autorizacion-unidad.service';

export const ROL_ORDENADOR = 'ORDENADOR_DEL_GASTO';
export const ROL_PROVEEDOR = 'PROVEEDOR';

// El ordenador no tiene rol de jefe ni de abogado: con uno de estos no es ordenador.
const ROLES_GESTION: ReadonlyArray<string> = [
  'JEFE_CONTRATACION_RECTOR',
  'JEFE_CONTRATACION_IDEXUD',
  'ABOGADO_CONTRATACION_RECTOR',
  'ABOGADO_CONTRATACION_IDEXUD',
];

const { RECTORIA, IDEXUD } = environment.UNIDADES_EJECUTORAS;
const ROLES_POR_UNIDAD: ReadonlyArray<{ unidad: number; jefe: string; abogado: string }> = [
  { unidad: RECTORIA, jefe: 'JEFE_CONTRATACION_RECTOR', abogado: 'ABOGADO_CONTRATACION_RECTOR' },
  { unidad: IDEXUD, jefe: 'JEFE_CONTRATACION_IDEXUD', abogado: 'ABOGADO_CONTRATACION_IDEXUD' },
];

const ROLES_PROVEEDOR: ReadonlyArray<string> = [ROL_PROVEEDOR, 'CONTRATISTA'];
// El alcance del supervisor está por definir: su consulta no se limita.
const ROL_SUPERVISOR = 'SUPERVISOR';

/**
 * Cambios que solo hace el abogado que creó el contrato: declinarlo o enviarlo a revisión del jefe
 * o, en IDEXUD, del supervisor. No incluye el paso al jefe tras las firmas (E15): el contrato ya
 * está suscrito.
 */
export const esCambioDelCreador = (cambio: {
  usuario_rol: string;
  estado_parametro_id: number;
  estado_interno_parametro_id: number;
}): boolean =>
  ROLES_POR_UNIDAD.some(({ abogado }) => abogado === cambio.usuario_rol) &&
  (cambio.estado_interno_parametro_id === environment.ESTADOS_INTERNOS.DECLINADO ||
    (cambio.estado_parametro_id === environment.ESTADOS_GENERALES.POR_SUSCRIBIR &&
      [
        environment.ESTADOS_INTERNOS.EN_REVISION_JEFE,
        environment.ESTADOS_INTERNOS.EN_REVISION_SUPERVISOR,
      ].includes(cambio.estado_interno_parametro_id)));

/**
 * El proveedor ve los contratos de su documento desde que se le envían a firma. Los que tienen
 * número ya se enviaron. En IDEXUD el número se asigna cuando él firma: antes ve los que tiene en
 * firma y los que rechazó.
 */
const limitesDelProveedor = (documento: string): AlcanceConsulta['limites'] => {
  const { EN_FIRMA_CONTRATISTA, RECHAZADO } = environment.ESTADOS_INTERNOS;
  const sinNumero = (estadoInternoId: number) => ({
    proveedor_numero_documento: documento,
    unidad_ejecutora_id: IDEXUD,
    numero_contrato__isnull: true,
    'estados.estado_interno_parametro_id': estadoInternoId,
    'estados.actual': true,
    'estados.activo': true,
  });
  return [
    sinNumero(EN_FIRMA_CONTRATISTA),
    { ...sinNumero(RECHAZADO), 'estados.usuario_rol': ROL_PROVEEDOR },
    { proveedor_numero_documento: documento, numero_contrato__isnull: false },
  ];
};

/** Contratos que puede consultar el usuario según sus roles. */
export interface AlcanceConsulta {
  /** Tercero del ordenador que consulta; `null` si el usuario no es ordenador. */
  terceroOrdenadorId: number | null;
  /**
   * Filtros del CRUD que limitan el listado. Con varios, el usuario ve la suma: no tienen
   * contratos en común. Vacío: sin límite.
   */
  limites: Record<string, string | number | boolean>[];
}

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

/**
 * Contratos que consulta cada rol. El ordenador del gasto ve los de Rectoría enviados a firma y solo
 * firma o rechaza los suyos; el jefe, los de su unidad; el abogado, los que creó; el proveedor, los
 * de su documento enviados a firma.
 */
@Injectable()
export class AlcanceOrdenadorService {
  private readonly logger = new Logger(AlcanceOrdenadorService.name);

  constructor(
    private readonly autorizacion: AutorizacionUnidadService,
    private readonly tercerosCrud: TercerosCrudService,
    private readonly gestionContractualCrud: GestionContractualCrudService,
  ) {}

  /**
   * Alcance del usuario que consulta. Los roles y el documento salen del token. Si no se identifica
   * al ordenador, abogado o proveedor lanza un error: nunca se responde el listado general.
   */
  async resolverAlcance(authorization?: string): Promise<AlcanceConsulta> {
    const identidad =
      await this.autorizacion.obtenerIdentidadUsuario(authorization);
    const { roles, documento, rolesCompletos } = identidad;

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
      return {
        terceroOrdenadorId: null,
        limites: await this.resolverLimites(identidad),
      };
    }

    this.validarDocumentoConsultado(identidad);
    return {
      terceroOrdenadorId: await this.consultarTercero(documento),
      limites: [],
    };
  }

  private async resolverLimites(
    identidad: IdentidadUsuario,
  ): Promise<AlcanceConsulta['limites']> {
    const { roles, documento } = identidad;
    const unidadesJefe = ROLES_POR_UNIDAD.filter(({ jefe }) => roles.includes(jefe));
    // En la unidad donde es jefe ya ve todos los contratos.
    const unidadesAbogado = ROLES_POR_UNIDAD.filter(
      ({ jefe, abogado }) => roles.includes(abogado) && !roles.includes(jefe),
    );

    if (unidadesJefe.length > 0 || unidadesAbogado.length > 0) {
      if (unidadesAbogado.length > 0) this.validarDocumentoConsultado(identidad);
      const creador =
        unidadesAbogado.length > 0 ? await this.consultarTercero(documento) : null;
      if (unidadesJefe.length === 0) return [{ usuario_id: creador }];
      return [
        ...unidadesJefe.map(({ unidad }) => ({ unidad_ejecutora_id: unidad })),
        ...unidadesAbogado.map(({ unidad }) => ({
          unidad_ejecutora_id: unidad,
          usuario_id: creador,
        })),
      ];
    }

    if (
      roles.some((rol) => ROLES_PROVEEDOR.includes(rol)) &&
      !roles.includes(ROL_SUPERVISOR)
    ) {
      if (!documento) {
        throw this.error(
          HttpStatus.FORBIDDEN,
          'No se identificó el documento de su usuario',
        );
      }
      return limitesDelProveedor(documento);
    }

    return [];
  }

  /** 502 si falta el documento porque autenticacion_mid no respondió: no es falta de permisos. */
  validarDocumentoConsultado({
    documento,
    rolesCompletos,
  }: Pick<IdentidadUsuario, 'documento' | 'rolesCompletos'>): void {
    if (!documento && !rolesCompletos) {
      throw this.error(
        HttpStatus.BAD_GATEWAY,
        'No fue posible consultar el documento del usuario',
      );
    }
  }

  /** 403 si el usuario no es el ordenador vigente del contrato (p. ej. es de otro). */
  async validarOrdenadorDelContrato(
    contratoId: number,
    documento: string | null,
  ): Promise<void> {
    const terceroId = await this.consultarTercero(documento);
    const respuesta = await this.gestionContractualCrud.get<{ Data: any[] }>(
      RECURSOS_CRUD.ordenador,
      {
        params: {
          ...aQueryCrud({ contrato_general_id: contratoId, activo: true }),
          limit: 0,
        },
        reintentos: true,
      },
    );
    // El error HTTP del CRUD se propaga con su status y su cuerpo; el 401, con el formato del MID.
    if (
      respuesta.error !== null &&
      respuesta.data !== null &&
      respuesta.status !== HttpStatus.UNAUTHORIZED
    ) {
      throw new HttpException(respuesta.data, respuesta.status);
    }
    const ordenadores = validarRespuestaAutenticada(respuesta)?.Data;
    if (terceroOrdenadorVigente(ordenadores) !== terceroId) {
      throw this.error(
        HttpStatus.FORBIDDEN,
        'Solo el ordenador del gasto asignado al contrato puede realizar esta acción',
      );
    }
  }

  /** 403 si el usuario no creó el contrato. */
  async validarCreadorDelContrato(
    contrato: any,
    documento: string | null,
  ): Promise<void> {
    const terceroId = await this.consultarTercero(documento);
    if (Number(contrato?.usuario_id) !== terceroId) {
      throw this.error(
        HttpStatus.FORBIDDEN,
        'Solo el abogado que creó el contrato puede enviarlo a revisión o declinarlo',
      );
    }
  }

  /** 403 si el contrato no está registrado con el documento del proveedor. */
  validarProveedorDelContrato(contrato: any, documento: string | null): void {
    const registrado = String(contrato?.proveedor_numero_documento ?? '').trim();
    if (!documento || registrado !== documento) {
      throw this.error(
        HttpStatus.FORBIDDEN,
        'Solo el contratista del contrato puede realizar esta acción',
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
    this.logger.warn('No se identificó el tercero del usuario autenticado');
    return this.error(
      HttpStatus.FORBIDDEN,
      'No se identificó el tercero de su usuario',
    );
  }

  private error(status: HttpStatus, mensaje: string): HttpException {
    return new HttpException(
      { Success: false, Status: status, Message: mensaje, Data: null },
      status,
    );
  }
}
