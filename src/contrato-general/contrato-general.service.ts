import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import { chunk, flatten } from 'lodash';
import {
  AlcanceConsulta,
  terceroOrdenadorVigente,
} from './alcance-ordenador.service';
import {
  ConteoEstados,
  PaginatedResponse,
  ResponseMetadata,
  ContratoResponse,
  ParametroBase,
} from '../interfaces/responses.interface';
import { BaseQueryParamsDto } from '../utils/query-params.base.dto';
import { datos } from './conf';
import { ParametroService } from '../parametro/parametro.service';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import { ProveedoresMidService } from '../services/proveedores-mid.service';
import { RespuestaServicio } from '../services/servicio-http.base';
import {
  ErrorServicio,
  esNoAutorizado,
  validarRespuesta,
  validarRespuestaAutenticada,
} from '../services/respuesta-servicio';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';
import { aQueryCrud } from '../utils/query-crud.utils';
import { environment } from 'src/environments/environment';
import { RegistrarEstadoContratoDto } from './dto/registrar-estado.dto';
import {
  cierreTrasFirma,
  puedeCerrarseTrasFirma,
  requiereHistorial,
  TransicionEstado,
  validarCambioEstado,
} from './maquina-estados';

// Tipo de parámetro de las vigencias: el Nombre de cada parámetro es el año.
const TIPO_PARAMETRO_VIGENCIA = environment.TIPOS_PARAMETRO.VIGENCIA;

const ZONA_HORARIA_FECHAS = 'America/Bogota';

// YYYY-MM-DD del día en curso en la zona horaria indicada.
const fechaDelDia = (zona: string, ahora: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zona,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ahora);

// Campos con los que el MF filtra la consulta de contratos y su nombre en
// contrato_general del CRUD. Los demás se envían tal cual (id,
// unidad_ejecutora_id...). vigencia y fechaCreacion se traducen aparte;
// estados.estado_parametro_id lo filtra el MID sobre el estado actual.
const CAMPOS_FILTRO_CONTRATO: Record<string, string> = {
  tipoContratoId: 'tipo_contrato_id',
  numeroElaboracion: 'consecutivo_elaboracion',
  'contratista.numero_documento': 'proveedor_numero_documento',
  'contratista.tipo_persona_id': 'tipo_persona_id',
};

const SIN_LIMITES: AlcanceConsulta = { terceroOrdenadorId: null, limites: [] };

// Estados que fijan fecha_aprobado: el VoBo del jefe en Rectoría (APROBADO_JEFE) y la
// firma del jefe en IDEXUD (FIRMADO_JEFE, E16), que es su aprobación.
const ESTADOS_INTERNOS_APROBACION = [
  environment.ESTADOS_INTERNOS.APROBADO_JEFE,
  environment.ESTADOS_INTERNOS.FIRMADO_JEFE,
];

// Campos que se piden al CRUD para el listado, con el nombre del campo en Go
// (el CRUD los busca así). Incluye los datos que muestra la tabla de consulta
// (número/consecutivo, unidad ejecutora, valor, tipo, contratista y fechas);
// estados llega con include.
const CAMPOS_LISTADO = [
  'Id',
  'NumeroContrato',
  'ConsecutivoElaboracion',
  'VigenciaId',
  'UnidadEjecutoraId',
  'TipoContratoId',
  'TipoMonedaId',
  'ValorPesos',
  'ValorContratoMe',
  'ProveedorNumeroDocumento',
  'TipoPersonaId',
  'ClaseProveedorId',
  'FechaCreacion',
  'FechaModificacion',
].join(',');

// Con fields el CRUD responde cada llave con el nombre del campo en Go
// (VigenciaId); el MID las devuelve en snake_case (vigencia_id).
const aSnakeCase = (campo: string): string =>
  campo.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

const diaSiguiente = (fecha: string): string => {
  const dia = new Date(`${fecha}T00:00:00Z`);
  dia.setUTCDate(dia.getUTCDate() + 1);
  return dia.toISOString().slice(0, 10);
};

@Injectable()
export class ContratoGeneralService {
  private readonly logger = new Logger(ContratoGeneralService.name);

  constructor(
    private readonly parametrosCrud: ParametroService,
    private readonly gestionContractualCrud: GestionContractualCrudService,
    private readonly proveedoresMid: ProveedoresMidService,
  ) {}

  private readonly parameterMap = {
    tipo_compromiso_id: environment.TIPOS_PARAMETRO.TIPO_COMPROMISO,
    tipo_contrato_id: environment.TIPOS_PARAMETRO.TIPO_CONTRATO,
    perfil_contratista_id: environment.TIPOS_PARAMETRO.PERFIL_CONTRATISTA,
    tipologia_especifica_id: environment.TIPOS_PARAMETRO.TIPOLOGIA_ESPECIFICA,
    modalidad_seleccion_id: environment.TIPOS_PARAMETRO.MODALIDAD_SELECCION,
    regimen_contratacion_id: environment.TIPOS_PARAMETRO.REGIMEN_CONTRATACION,
    procedimiento_id: environment.TIPOS_PARAMETRO.PROCEDIMIENTO,
    clase_proveedor_id: environment.TIPOS_PARAMETRO.CLASE_PROVEEDOR,
    tipo_moneda_id: environment.TIPOS_PARAMETRO.TIPO_MONEDA,
    tipo_gasto_id: environment.TIPOS_PARAMETRO.TIPO_GASTO,
    origen_recursos_id: environment.TIPOS_PARAMETRO.ORIGEN_RECURSOS,
    origen_presupuesto_id: environment.TIPOS_PARAMETRO.ORIGEN_PRESUPUESTO,
    tema_gasto_inversion_id: environment.TIPOS_PARAMETRO.TEMA_GASTO_INVERSION,
    medio_pago_id: environment.TIPOS_PARAMETRO.MEDIO_PAGO,
    unidad_ejecutora_id: environment.TIPOS_PARAMETRO.UNIDAD_EJECUTORA,
    estado_contrato_id: environment.TIPOS_PARAMETRO.ESTADO_GENERAL,
    tipo_persona_id: environment.TIPOS_PARAMETRO.TIPO_PERSONA,
  } as const;


  async consultarInfoContrato(id: number): Promise<any> {
    try {
      const response = validarRespuestaAutenticada(
        await this.gestionContractualCrud.get<ContratoResponse>(
          `${RECURSOS_CRUD.contratoGeneral}/${id}`,
          { reintentos: true },
        ),
      );

      if (!response?.Data) {
        this.logger.warn(`Respuesta inválida para el contrato ${id}`);
        throw new NotFoundException(
          `Contrato general con ID ${id} no encontrado o respuesta inválida`,
        );
      }

      return response.Data;
    } catch (error: any) {
      if (esNoAutorizado(error)) throw error;
      if (error instanceof ErrorServicio) {
        if (error.status === 404) {
          throw new NotFoundException(
            `Contrato general con ID ${id} no encontrado`,
          );
        }
        this.logger.error(
          `Error al consultar el contrato ${id}: ${JSON.stringify(error.data)}`,
        );
      }
      throw new InternalServerErrorException(
        `Error al consultar el contrato: ${error.message}`,
      );
    }
  }

  private async cargarCacheParametros(): Promise<
    Map<number, Map<number, ParametroBase>>
  > {
    const tipoParametroId = new Array(Object.values(this.parameterMap))[0];
    
    const tipoParametroIds = tipoParametroId.map(t => t.toString())
    
    const parametros = await this.parametrosCrud.getParametrosIndexados(tipoParametroIds);

    return parametros;
  }

  private async transformarContratos(
    contratos: any[],
    cacheParametros: Map<number, Map<number, ParametroBase>>,
    ids: boolean = false,
  ): Promise<any[]> {
    const contratosNormales = await Promise.all(
      contratos.map(async (contratoRaw) => {
        const contratoTransformado = { ...contratoRaw };

        Object.entries(this.parameterMap).forEach(([key, tipoParametroId]) => {
          if (contratoRaw[key] != null && key.endsWith('_id')) {
            const parametrosMap = cacheParametros.get(tipoParametroId);
            const newKey = key.replace('_id', '');

            if (parametrosMap && parametrosMap.has(contratoRaw[key])) {
              const parametro = parametrosMap.get(contratoRaw[key]);
              contratoTransformado[ids ? newKey : key] = parametro?.Nombre;
              if (
                key === 'tipo_moneda_id' &&
                parametro?.CodigoAbreviacion?.trim()
              ) {
                contratoTransformado.tipo_moneda_codigo =
                  parametro.CodigoAbreviacion.trim().toUpperCase();
              }
            }
          }
        });

        if (contratoTransformado.estados) {
          const estadoParametroMap = cacheParametros.get(
            this.parameterMap.estado_contrato_id,
          );
          if (
            estadoParametroMap &&
            contratoTransformado.estados.estado_parametro_id != null
          ) {
            const estadoId = contratoTransformado.estados.estado_parametro_id;
            const nombre = estadoParametroMap.get(estadoId)?.Nombre ?? estadoId;
            // Con ids el id queda en estado_parametro_id y el nombre va aparte, como en
            // el resto de campos; sin ids el nombre reemplaza al id.
            if (ids) {
              contratoTransformado.estados.estado_parametro = nombre;
            } else {
              contratoTransformado.estados.estado_parametro_id = nombre;
            }
          }
        }

        if (contratoTransformado.contratista) {
          const tipoPersonaMap = cacheParametros.get(
            this.parameterMap.tipo_persona_id,
          );
          const tipoPersonaIdRaw =
            contratoTransformado.contratista.tipo_persona_id;
          if (tipoPersonaMap && tipoPersonaIdRaw != null) {
            const nombreParam = tipoPersonaMap.get(tipoPersonaIdRaw)?.Nombre;
            if (ids) {
              contratoTransformado.contratista.tipo_persona =
                nombreParam ?? tipoPersonaIdRaw;
            } else {
              contratoTransformado.contratista.tipo_persona_id =
                nombreParam ?? tipoPersonaIdRaw;
            }
          }
        }

        // Agregar contratista
        const numeroDocumento =
          contratoRaw.contratista?.numero_documento ?? 'Desconocido';

        if (numeroDocumento !== 'Desconocido') {
          const proveedor = await this.consultarProveedor(numeroDocumento);
          contratoTransformado.contratista.nombre = proveedor.nombre;

          if (proveedor.tipoPersona) {
            const claveTipo = ids ? 'tipo_persona' : 'tipo_persona_id';
            const valorActual = contratoTransformado.contratista[claveTipo];
            if (valorActual == null || typeof valorActual === 'number') {
              contratoTransformado.contratista[claveTipo] =
                proveedor.tipoPersona;
            }
          }
        }

        return contratoTransformado;
      }),
    );

    return contratosNormales;
  }

  private async transformarContratosConIdSeparados(
    contratos: any[],
    cacheParametros: Map<number, Map<number, ParametroBase>>,
  ): Promise<any[]> {
    const contratosNormales = await Promise.all(
      contratos.map(async (contratoRaw) => {
        const contratoTransformado: any = {
          id: contratoRaw.id,
        };

        Object.entries(this.parameterMap).forEach(([key, tipoParametroId]) => {
          if (contratoRaw[key] != null) {
            const parametrosMap = cacheParametros.get(tipoParametroId);
            if (parametrosMap && parametrosMap.has(contratoRaw[key])) {
              const parametro = parametrosMap.get(contratoRaw[key]);
              contratoTransformado[key] = contratoRaw[key];
              contratoTransformado[key.replace('_id', '')] = parametro?.Nombre;
              if (
                key === 'tipo_moneda_id' &&
                parametro?.CodigoAbreviacion?.trim()
              ) {
                contratoTransformado.tipo_moneda_codigo =
                  parametro.CodigoAbreviacion.trim().toUpperCase();
              }
            }
          }
        });

        [
          'numero_contrato',
          'consecutivo_elaboracion',
          'vigencia',
          'valor_pesos',
          'valor_contrato_me',
          'fecha_creacion',
          'fecha_modificacion',
          'fecha_aprobado',
        ].forEach((campo) => {
          if (contratoRaw[campo] !== undefined) {
            contratoTransformado[campo] = contratoRaw[campo];
          }
        });

        if (contratoRaw.estados) {
          contratoTransformado.estados = {
            id: contratoRaw.estados.id,
            contrato_general_id: contratoRaw.estados.contrato_general_id,
            usuario_id: contratoRaw.estados.usuario_id,
            usuario_rol: contratoRaw.estados.usuario_rol,
          };

          const estadoParametroMap = cacheParametros.get(
            this.parameterMap.estado_contrato_id,
          );
          if (
            estadoParametroMap &&
            contratoRaw.estados.estado_parametro_id != null
          ) {
            contratoTransformado.estados.estado_parametro_id =
              contratoRaw.estados.estado_parametro_id;
            contratoTransformado.estados.estado_parametro =
              estadoParametroMap.get(contratoRaw.estados.estado_parametro_id)
                ?.Nombre ?? contratoRaw.estados.estado_parametro_id;
          }

          [
            'estado_interno_parametro_id',
            'motivo',
            'actual',
            'fecha_evento',
            'activo',
            'fecha_creacion',
            'fecha_modificacion',
          ].forEach((campo) => {
            if (contratoRaw.estados[campo] !== undefined) {
              contratoTransformado.estados[campo] = contratoRaw.estados[campo];
            }
          });
        }

        if (contratoRaw.contratista) {
          contratoTransformado.contratista = {
            id: contratoRaw.contratista.id,
            numero_documento: contratoRaw.contratista.numero_documento,
          };

          const tipoPersonaMap = cacheParametros.get(
            this.parameterMap.tipo_persona_id,
          );
          if (
            tipoPersonaMap &&
            contratoRaw.contratista.tipo_persona_id != null
          ) {
            contratoTransformado.contratista.tipo_persona_id =
              contratoRaw.contratista.tipo_persona_id;
            contratoTransformado.contratista.tipo_persona =
              tipoPersonaMap.get(contratoRaw.contratista.tipo_persona_id)
                ?.Nombre ?? contratoRaw.contratista.tipo_persona_id;
          }

          if (contratoRaw.contratista.clase_contratista_id) {
            const claseContratistaMap = cacheParametros.get(
              this.parameterMap.clase_proveedor_id,
            );
            if (claseContratistaMap) {
              contratoTransformado.contratista.clase_contratista_id =
                contratoRaw.contratista.clase_contratista_id;
              contratoTransformado.contratista.clase_contratista =
                claseContratistaMap.get(
                  contratoRaw.contratista.clase_contratista_id,
                )?.Nombre ?? contratoRaw.contratista.clase_contratista_id;
            }
          }

          [
            'activo',
            'fecha_creacion',
            'fecha_modificacion',
            'contrato_general_id',
          ].forEach((campo) => {
            if (contratoRaw.contratista[campo] !== undefined) {
              contratoTransformado.contratista[campo] =
                contratoRaw.contratista[campo];
            }
          });

          const numeroDocumento =
            contratoRaw.contratista.numero_documento ?? 'Desconocido';
          if (numeroDocumento !== 'Desconocido') {
            const proveedor = await this.consultarProveedor(numeroDocumento);
            contratoTransformado.contratista.nombre = proveedor.nombre;
            if (
              proveedor.tipoPersona &&
              (contratoTransformado.contratista.tipo_persona == null ||
                typeof contratoTransformado.contratista.tipo_persona ===
                  'number')
            ) {
              contratoTransformado.contratista.tipo_persona =
                proveedor.tipoPersona;
            }
          } else {
            contratoTransformado.contratista.nombre = null;
          }
        }

        return contratoTransformado;
      }),
    );

    return contratosNormales;
  }

  async getAllWithIds(
    queryParams: BaseQueryParamsDto,
    { terceroOrdenadorId, limites }: AlcanceConsulta = SIN_LIMITES,
  ): Promise<PaginatedResponse<any>> {
    try {
      const baseUrl = 'contratos-generales';
      const fields = CAMPOS_LISTADO;
      const include = 'estados';
      const vigencias = await this.consultarVigencias();
      const queryBase = { activo: true };
      // El estado no va al CRUD: el MID toma el estado actual de cada
      // contrato y filtra por él.
      const { 'estados.estado_parametro_id': estadoFiltro, ...queryFilter } =
        this.filtroContratosACrud(queryParams.queryFilter, vigencias);

      const query = { ...queryBase, ...queryFilter };

      const params = {
        fields,
        ...this.queryListado(query, terceroOrdenadorId !== null, estadoFiltro),
        include,
        limit: queryParams.limit ?? 10,
        offset: queryParams.offset ?? 0,
      };

      const url = `${baseUrl}?${Object.entries(params)
        .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
        .join('&')}`;

      this.logger.log(`Consultando contratos generales en ${url}`);

      const response = await this.consultarPagina(params, query, limites);

      if (!response?.Data) {
        this.logger.warn('Respuesta inválida al consultar contratos generales');
        throw new NotFoundException('Contratos generales no encontrados');
      }

      const contratos = response.Data.map((contrato) =>
        this.aFormaListado(contrato, vigencias),
      ).filter(
        (contrato) =>
          estadoFiltro == null ||
          Number(contrato.estados?.estado_parametro_id) === Number(estadoFiltro),
      );

      const cacheParametros = await this.cargarCacheParametros();

      const BATCH_SIZE = 25;
      const batches = chunk(contratos, BATCH_SIZE);

      const results = await Promise.all(
        batches.map((batch) =>
          this.transformarContratosConIdSeparados(batch, cacheParametros),
        ),
      );

      const metadata: ResponseMetadata = response.Metadata || {
        total: response.Data.length,
        limit: queryParams.limit || 10,
        offset: queryParams.offset || 0,
        currentPage:
          Math.floor((queryParams.offset || 0) / (queryParams.limit || 10)) + 1,
        totalPages: Math.ceil(
          response.Data.length / (queryParams.limit || 10),
        ),
        hasNextPage:
          (queryParams.offset || 0) + (queryParams.limit || 10) <
          response.Data.length,
        hasPreviousPage: (queryParams.offset || 0) > 0,
      };
      if (terceroOrdenadorId !== null) {
        metadata.conteo_estados = await this.contarPorEstado(
          query,
          [...(cacheParametros.get(this.parameterMap.estado_contrato_id)?.keys() ?? [])],
        );
      }

      return {
        Data: flatten(results),
        Metadata: metadata,
      };
    } catch (error: any) {
      if (esNoAutorizado(error)) throw error;
      this.logger.error('Error en getAll:', error);
      throw new InternalServerErrorException(
        `Error al consultar contratos generales: ${error.message}`,
      );
    }
  }

  async getAll(
    queryParams: BaseQueryParamsDto,
    ids: boolean = false,
    { terceroOrdenadorId, limites }: AlcanceConsulta = SIN_LIMITES,
  ): Promise<PaginatedResponse<any>> {
    try {
      const baseUrl = 'contratos-generales';
      const fields = CAMPOS_LISTADO;
      const include =
        terceroOrdenadorId !== null ? 'estados,ordenadores' : 'estados';
      const vigencias = await this.consultarVigencias();
      const queryBase = { activo: true };
      // El estado no va al CRUD: el MID toma el estado actual de cada
      // contrato y filtra por él.
      const { 'estados.estado_parametro_id': estadoFiltro, ...queryFilter } =
        this.filtroContratosACrud(queryParams.queryFilter, vigencias);

      const query = { ...queryBase, ...queryFilter };

      const params = {
        fields,
        ...this.queryListado(query, terceroOrdenadorId !== null, estadoFiltro),
        include,
        limit: queryParams.limit ?? 10,
        offset: queryParams.offset ?? 0,
      };

      const url = `${baseUrl}?${Object.entries(params)
        .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
        .join('&')}`;

      this.logger.log(`Consultando contratos generales en ${url}`);

      const response = await this.consultarPagina(params, query, limites);

      if (!response?.Data) {
        this.logger.warn('Respuesta inválida al consultar contratos generales');
        throw new NotFoundException('Contratos generales no encontrados');
      }

      const contratos = response.Data.map((contrato) =>
        this.aFormaListado(contrato, vigencias),
      ).filter(
        (contrato) =>
          estadoFiltro == null ||
          Number(contrato.estados?.estado_parametro_id) === Number(estadoFiltro),
      );

      const propios = new Set(
        response.Data.filter(
          (c) =>
            terceroOrdenadorId !== null &&
            terceroOrdenadorVigente(c.ordenadores) === terceroOrdenadorId,
        ).map((c) => Number(c.Id ?? c.id)),
      );

      const cacheParametros = await this.cargarCacheParametros();

      const BATCH_SIZE = 25;
      const batches = chunk(contratos, BATCH_SIZE);

      const results = await Promise.all(
        batches.map((batch) =>
          this.transformarContratos(batch, cacheParametros, ids),
        ),
      );
      // La unidad ejecutora queda como id (no como nombre): el MF elige las
      // acciones del listado con la máquina de estados de la unidad. Con ids
      // todos los id ya quedan como id; esto conserva la respuesta sin ids.
      const data = flatten(results).map((contrato, i) => ({
        ...contrato,
        unidad_ejecutora_id: contratos[i].unidad_ejecutora_id,
        // El MF oculta las acciones de los contratos de otro ordenador.
        ...(terceroOrdenadorId !== null && {
          ordenador_propio: propios.has(Number(contratos[i].id)),
        }),
      }));

      const metadata: ResponseMetadata = response.Metadata || {
        total: response.Data.length,
        limit: queryParams.limit || 10,
        offset: queryParams.offset || 0,
        currentPage:
          Math.floor((queryParams.offset || 0) / (queryParams.limit || 10)) + 1,
        totalPages: Math.ceil(
          response.Data.length / (queryParams.limit || 10),
        ),
        hasNextPage:
          (queryParams.offset || 0) + (queryParams.limit || 10) <
          response.Data.length,
        hasPreviousPage: (queryParams.offset || 0) > 0,
      };
      if (terceroOrdenadorId !== null) {
        metadata.conteo_estados = await this.contarPorEstado(
          query,
          [...(cacheParametros.get(this.parameterMap.estado_contrato_id)?.keys() ?? [])],
        );
      }

      return {
        Data: data,
        Metadata: metadata,
      };
    } catch (error: any) {
      if (esNoAutorizado(error)) throw error;
      this.logger.error('Error en getAll:', error);
      throw new InternalServerErrorException(
        `Error al consultar contratos generales: ${error.message}`,
      );
    }
  }

  /**
   * Página del listado dentro de los límites del usuario. El CRUD solo combina filtros con "y": con
   * varios límites se consulta cada uno y la página los recorre en orden, como una sola lista.
   */
  private async consultarPagina(
    params: Record<string, any>,
    filtro: Record<string, unknown>,
    limites: AlcanceConsulta['limites'],
  ): Promise<PaginatedResponse<any>> {
    const consultar = async (propios: Record<string, any>) =>
      validarRespuestaAutenticada(
        await this.gestionContractualCrud.get<PaginatedResponse<any>>(
          RECURSOS_CRUD.contratoGeneral,
          { params: { ...params, ...propios }, reintentos: true },
        ),
      );
    if (limites.length === 0) return consultar({});

    // El límite va al final: si el queryFilter del cliente repite un campo, el CRUD toma el último
    // valor. Si el cliente filtra por otro valor va 0: ningún contrato lo tiene y sale vacío.
    const queryLimitado = (limite: Record<string, string | number>) => {
      const forzado = Object.fromEntries(
        Object.entries(limite).map(([campo, valor]) => [
          campo,
          String(filtro[campo] || valor) === String(valor) ? valor : 0,
        ]),
      );
      return { query: `${params.query},${aQueryCrud(forzado).query}` };
    };
    if (limites.length === 1) return consultar(queryLimitado(limites[0]));

    const limit = Number(params.limit);
    const offset = Number(params.offset);
    const Data: any[] = [];
    let total = 0;
    for (const limite of limites) {
      const completa = limit > 0 && Data.length >= limit;
      const respuesta = await consultar({
        ...queryLimitado(limite),
        // Orden fijo: sin él, una fila podría repetirse o faltar entre páginas.
        sortby: 'id',
        order: 'asc',
        // Con la página completa solo falta el total. limit 0 trae todos.
        limit: completa ? 1 : limit > 0 ? limit - Data.length : 0,
        offset: completa ? 0 : Math.max(0, offset - total),
      });
      if (!respuesta?.Data) return respuesta;
      if (!completa) Data.push(...respuesta.Data);
      total += Number(respuesta.Metadata?.total ?? respuesta.Data.length);
    }

    const currentPage = limit > 0 ? Math.floor(offset / limit) + 1 : 1;
    const totalPages = limit > 0 ? Math.ceil(total / limit) : 1;
    return {
      Data,
      Metadata: {
        total,
        limit,
        offset,
        currentPage,
        totalPages,
        hasNextPage: currentPage < totalPages,
        hasPreviousPage: currentPage > 1,
      },
    };
  }

  /**
   * query del listado para el CRUD. La consulta del ordenador se limita a los
   * contratos de Rectoría, la única unidad en la que interviene, que ya se enviaron a firma
   * (al enviarlos reciben el número) y, si se filtra por estado, agrega el estado actual, para que la página y el total salgan del mismo conjunto. Van al
   * final: si el queryFilter del cliente repite un campo, el CRUD toma el último valor.
   */
  private queryListado(
    filtro: Record<string, unknown>,
    esOrdenador: boolean,
    estadoId?: unknown,
  ): Record<string, string> {
    const base = aQueryCrud(filtro);
    if (!esOrdenador) return base;

    const { RECTORIA } = environment.UNIDADES_EJECUTORAS;
    const unidad = filtro.unidad_ejecutora_id || RECTORIA;

    const limite = aQueryCrud({
      // Si se filtra por otra unidad va 0: ningún contrato la tiene y la lista sale vacía.
      unidad_ejecutora_id: Number(unidad) === RECTORIA ? RECTORIA : 0,
      numero_contrato__isnull: false,
      ...(estadoId != null && {
        'estados.estado_parametro_id': Number(estadoId) || 0,
        'estados.actual': true,
        'estados.activo': true,
      }),
    });
    return {
      query: [base.query, limite.query].filter(Boolean).join(','),
      // Orden fijo: sin él, una fila podría repetirse o faltar entre páginas.
      sortby: 'id',
      order: 'asc',
    };
  }

  /**
   * Contratos que ve el ordenador y cumplen el filtro: en total y por estado general actual.
   * `undefined` si falla: el listado se responde sin los conteos.
   */
  private async contarPorEstado(
    filtro: Record<string, unknown>,
    estados: number[],
  ): Promise<ConteoEstados | undefined> {
    const contar = async (estadoId?: number): Promise<number> => {
      const respuesta = validarRespuestaAutenticada(
        await this.gestionContractualCrud.get<PaginatedResponse<any>>(
          RECURSOS_CRUD.contratoGeneral,
          {
            params: {
              fields: 'Id',
              ...this.queryListado(filtro, true, estadoId),
              limit: 1,
            },
            reintentos: true,
          },
        ),
      );
      return Number(respuesta?.Metadata?.total ?? 0);
    };
    try {
      const [total, ...porEstado] = await Promise.all([
        contar(),
        ...estados.map((estado) => contar(estado)),
      ]);
      return {
        total,
        estados: Object.fromEntries(
          estados.map((estado, i) => [estado, porEstado[i]]),
        ),
      };
    } catch (error) {
      if (esNoAutorizado(error)) throw error;
      this.logger.warn(`No se obtuvo el conteo por estado: ${error?.message}`);
      return undefined;
    }
  }

  // Traduce el queryFilter del MF ("campo":valor,"campo":valor) a los campos
  // de contrato_general en el CRUD.
  private filtroContratosACrud(
    queryFilter: string | undefined,
    vigencias: Map<number, string>,
  ): Record<string, unknown> {
    const { vigencia, fechaCreacion, ...resto } = queryFilter
      ? JSON.parse(`{${queryFilter}}`)
      : ({} as Record<string, any>);

    const filtro: Record<string, unknown> = {};
    for (const [campo, valor] of Object.entries(resto)) {
      filtro[CAMPOS_FILTRO_CONTRATO[campo] ?? campo] = valor;
    }

    if (vigencia) {
      // Un año sin parámetro de vigencia va como 0: ningún contrato lo tiene
      // y el CRUD responde vacío, como con el CRUD en NestJS.
      filtro.vigencia_id =
        [...vigencias].find(([, anio]) => anio === String(vigencia))?.[0] ?? 0;
    }

    if (fechaCreacion?.start) filtro.fecha_creacion__gte = fechaCreacion.start;
    // fecha_creacion tiene hora: el día final entra completo.
    if (fechaCreacion?.end) {
      filtro.fecha_creacion__lt = diaSiguiente(fechaCreacion.end);
    }

    return filtro;
  }

  // Lleva un contrato del CRUD (CAMPOS_LISTADO con nombres de Go y la lista
  // de estados) a la forma que respondía antes con el CRUD en NestJS y que usa
  // el MF: vigencia como año, contratista como objeto y estados como el estado
  // actual.
  private aFormaListado(contratoCrud: any, anios: Map<number, string>): any {
    const { estados, ...campos } = contratoCrud;
    const contrato: any = Object.fromEntries(
      Object.entries(campos).map(([campo, valor]) => [aSnakeCase(campo), valor]),
    );
    const resultado: any = {
      id: contrato.id,
      vigencia: anios.get(contrato.vigencia_id) ?? null,
      tipo_contrato_id: contrato.tipo_contrato_id,
      // El MF elige las acciones del listado con la máquina de estados de la unidad.
      unidad_ejecutora_id: contrato.unidad_ejecutora_id,
      fecha_creacion: contrato.fecha_creacion,
      fecha_modificacion: contrato.fecha_modificacion,
    };

    if (contrato.numero_contrato !== undefined) {
      resultado.numero_contrato = contrato.numero_contrato;
    }
    if (contrato.consecutivo_elaboracion !== undefined) {
      resultado.consecutivo_elaboracion = contrato.consecutivo_elaboracion;
    }
    if (contrato.tipo_moneda_id !== undefined) {
      resultado.tipo_moneda_id = contrato.tipo_moneda_id;
    }
    if (contrato.valor_pesos !== undefined) {
      resultado.valor_pesos = contrato.valor_pesos;
    }
    if (contrato.valor_contrato_me !== undefined) {
      resultado.valor_contrato_me = contrato.valor_contrato_me;
    }

    const listaEstados = Array.isArray(estados) ? estados : [];
    const actual = listaEstados.find((estado) => estado?.actual);
    if (actual) {
      // El CRUD entrega la llave foránea como el objeto del contrato.
      resultado.estados = {
        ...actual,
        contrato_general_id:
          actual.contrato_general_id?.id ?? actual.contrato_general_id,
      };
    }

    const estadoAprobado = this.seleccionarAprobacionMasReciente(listaEstados);
    const fechaAprobado = this.extraerFechaSoloDia(
      estadoAprobado?.fecha_evento ?? estadoAprobado?.fecha_creacion,
    );
    if (fechaAprobado) {
      resultado.fecha_aprobado = fechaAprobado;
    }

    if (
      contrato.proveedor_numero_documento != null ||
      contrato.tipo_persona_id != null
    ) {
      resultado.contratista = {
        numero_documento: contrato.proveedor_numero_documento,
        tipo_persona_id: contrato.tipo_persona_id,
        clase_contratista_id: contrato.clase_proveedor_id,
      };
    }

    return resultado;
  }

  private seleccionarAprobacionMasReciente(listaEstados: any[]): any | undefined {
    const aprobaciones = listaEstados.filter((estado) =>
      ESTADOS_INTERNOS_APROBACION.includes(
        Number(estado?.estado_interno_parametro_id),
      ),
    );
    if (aprobaciones.length === 0) {
      return undefined;
    }

    const marcaTiempo = (estado: any): number => {
      const ms = Date.parse(estado?.fecha_creacion ?? estado?.fecha_evento ?? '');
      return Number.isNaN(ms) ? 0 : ms;
    };

    return aprobaciones.reduce((reciente, candidato) => {
      const tCandidato = marcaTiempo(candidato);
      const tReciente = marcaTiempo(reciente);
      if (tCandidato !== tReciente) {
        return tCandidato > tReciente ? candidato : reciente;
      }
      return Number(candidato?.id ?? 0) >= Number(reciente?.id ?? 0)
        ? candidato
        : reciente;
    });
  }

  // Devuelve YYYY-MM-DD para evitar que fechas medianoche UTC se corran un día en UTC-5.
  private extraerFechaSoloDia(valor: unknown): string | null {
    const texto = valor != null ? String(valor).trim() : '';
    if (!texto) {
      return null;
    }
    const coincidencia = texto.match(/^(\d{4}-\d{2}-\d{2})/);
    return coincidencia ? coincidencia[1] : texto;
  }

  // Año de cada vigencia por el Id de su parámetro, tomado del caché de
  // parámetros (solo guarda los activos).
  private async consultarVigencias(): Promise<Map<number, string>> {
    const parametros = await this.parametrosCrud.getParametrosIndexados([
      String(TIPO_PARAMETRO_VIGENCIA),
    ]);
    const vigencias = parametros.get(TIPO_PARAMETRO_VIGENCIA) ?? new Map();
    return new Map(
      [...vigencias.values()].map((parametro): [number, string] => [
        parametro.Id,
        String(parametro.Nombre).trim(),
      ]),
    );
  }

  async getContratoTransformed(id: number, ids: boolean = false): Promise<any> {
    this.logger.log(`Consultando contrato transformado para ID ${id}`);
    try {
      const contratoRaw = await this.consultarInfoContrato(id);
      const cacheParametros = await this.cargarCacheParametros();
      const [contratoTransformado] = await this.transformarContratos(
        [contratoRaw],
        cacheParametros,
        ids,
      );
      return this.aFormaConsumidores(contratoTransformado);
    } catch (error) {
      this.logger.error(
        `Error en getContratoTransformed para ID ${id}:`,
        error,
      );
      throw error;
    }
  }

  // Forma del contrato que usan el MF y minuta_contractual_mid: renombra
  // fecha_suscripcion_estudio y origen_presupuesto(_id) y deja las fechas sin hora.
  private aFormaConsumidores(contrato: any): any {
    const {
      fecha_suscripcion_estudio,
      origen_presupuesto_id,
      origen_presupuesto,
      ...resto
    } = contrato;
    const soloFecha = (fecha?: string | null) => fecha?.slice(0, 10) ?? fecha;

    return {
      ...resto,
      fecha_inicial: soloFecha(contrato.fecha_inicial),
      fecha_final: soloFecha(contrato.fecha_final),
      fecha_suscripcion: soloFecha(contrato.fecha_suscripcion),
      fecha_suscripcion_estudios: soloFecha(fecha_suscripcion_estudio),
      origen_presupuestos_id: origen_presupuesto_id,
      origen_presupuestos: origen_presupuesto,
    };
  }

  private formatearTipoPersonaProveedor(raw: any): string | null {
    const texto =
      typeof raw === 'string'
        ? raw.trim()
        : typeof raw?.valor === 'string'
          ? raw.valor.trim()
          : '';
    if (!texto) {
      return null;
    }

    const normalizado = texto
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();

    if (normalizado === 'NATURAL' || normalizado === 'PERSONA NATURAL') {
      return 'Persona Natural';
    }
    if (normalizado === 'JURIDICA' || normalizado === 'PERSONA JURIDICA') {
      return 'Persona Jurídica';
    }
    return texto;
  }

  private async consultarProveedor(
    id: number,
  ): Promise<{ nombre: string | null; tipoPersona: string | null }> {
    try {
      const data = validarRespuesta(
        await this.proveedoresMid.get<ContratoResponse>(
          `contratistas?id=${id}`,
        ),
      );
      const proveedor = data?.Data?.proveedor;
      return {
        nombre: proveedor?.nombre_completo_proveedor ?? null,
        tipoPersona: this.formatearTipoPersonaProveedor(proveedor?.tipo_persona),
      };
    } catch (error) {
      console.error('Error en consultarProveedor:', error);
      return { nombre: null, tipoPersona: null };
    }
  }

  // Información de contratos generales por unidad y vigencia
  async obtenerConteo(body: any, endpoint: string): Promise<any> {
    try {
      const data = validarRespuestaAutenticada(
        await this.gestionContractualCrud.post<any>(
          `${RECURSOS_CRUD.contratoGeneral}/${endpoint}`,
          body,
        ),
      );

      // El CRUD responde Status como número en los éxitos y como texto en los errores.
      if (!data.Success || Number(data.Status) !== 200) {
        return null;
      }

      return data.Data;
    } catch (error) {
      // Un 401 del CRUD no es un conteo inválido: sale como 401 (#439).
      if (esNoAutorizado(error)) throw error;
      return null;
    }
  }

  // Los dos conteos del CRUD exigen vigencia_id, el Id del parámetro de vigencia.
  private leerVigenciaId(body: any): number {
    const vigenciaId = Number(body?.vigencia_id);
    if (!Number.isInteger(vigenciaId) || vigenciaId <= 0) {
      throw new BadRequestException({
        Success: false,
        Status: HttpStatus.BAD_REQUEST,
        Message: 'El campo vigencia_id es requerido y debe ser un entero',
        Data: null,
      });
    }
    return vigenciaId;
  }

  async generarConsecutivo(body: any) {
    const vigenciaId = this.leerVigenciaId(body);

    try {
      const { unidad_ejecutora_id } = body;
      if (!unidad_ejecutora_id) {
        throw new Error(`El campo unidad_ejecutora_id es requerido`);
      }

      let conteo = await this.obtenerConteo(
        {
          unidad_ejecutora_id: Number(unidad_ejecutora_id),
          vigencia_id: vigenciaId,
        },
        'conteo-consecutivo',
      );
      if (!Number.isInteger(conteo) || conteo < 0) {
        throw new Error('Error al obtener el conteo de los contratos');
      }

      const numeroContrato = conteo + 1;
      return numeroContrato.toString();
    } catch (error: any) {
      if (esNoAutorizado(error)) throw error;
      throw new InternalServerErrorException(
        `Error al generar consecutivo del contrato: ${error.message}`,
      );
    }
  }

  async generarNumeroContrato(body: any) {
    const vigenciaId = this.leerVigenciaId(body);

    try {
      const { unidad_ejecutora_id, estado } = body;
      if (!unidad_ejecutora_id) {
        throw new Error(`El campo unidad_ejecutora_id es requerido`);
      }
      if (!estado) {
        throw new Error('El campo estado es requerido');
      }

      const formato = await this.obtenerFormatoNumero(Number(unidad_ejecutora_id));
      if (!formato || formato.prefijo == null || formato.sufijo == null) {
        throw new Error('Unidad ejecutora invalida');
      }

      const conteo = await this.contarNumeros(
        Number(unidad_ejecutora_id),
        vigenciaId,
        Number(estado),
      );
      return formato.prefijo + (conteo + 1) + formato.sufijo;
    } catch (error: any) {
      if (esNoAutorizado(error)) throw error;
      throw new InternalServerErrorException(
        `Error al generar número de contrato: ${error.message}`,
      );
    }
  }

  async obtenerFormatoNumero(
    unidadEjecutoraId: number,
  ): Promise<{ prefijo: string; sufijo: string } | null> {
    const id = Number(unidadEjecutoraId);
    if (datos[id] && datos[id].prefijo != null && datos[id].sufijo != null) {
      return datos[id];
    }

    try {
      const mapaParametros = await this.parametrosCrud.getParametrosIndexados([
        String(this.parameterMap.unidad_ejecutora_id),
      ]);
      const unidadesMap = mapaParametros?.get(this.parameterMap.unidad_ejecutora_id);
      const parametro = unidadesMap?.get(id);

      if (parametro) {
        const codigo = (parametro.CodigoAbreviacion || '').trim();
        if (!codigo) {
          // Sin código de abreviación no se puede asignar prefijo diferenciado,
          // evitando colisiones con la numeración de Rectoría en la misma vigencia.
          return null;
        }
        const prefijo = codigo.endsWith('-') ? codigo : `${codigo}-`;
        return { prefijo, sufijo: '' };
      }
    } catch (error: any) {
      this.logger.warn(
        `Error al consultar parámetro de la unidad ejecutora ${id}: ${error.message}`,
      );
    }

    return null;
  }

  // Contratos de la unidad y la vigencia que tienen o tuvieron el estado.
  private async contarNumeros(
    unidadEjecutoraId: number,
    vigenciaId: number,
    estado: number,
  ): Promise<number> {
    const conteo = await this.obtenerConteo(
      { unidad_ejecutora_id: unidadEjecutoraId, vigencia_id: vigenciaId, estado },
      'conteo-numero-contrato',
    );
    if (!Number.isInteger(conteo) || conteo < 0) {
      throw new Error('Error al obtener el conteo de los contratos');
    }
    return conteo;
  }

  // Registra un estado del contrato. Al pasar a SUSCRITO, si el contrato no tiene
  // número, lo calcula y lo guarda antes del estado: un reintento tras una falla
  // a mitad encuentra el número y no genera otro. Al entrar a SUSCRITO desde otro
  // estado general guarda también fecha_suscripcion, en el mismo PUT que el número.
  async registrarEstado(id: number, cambio: RegistrarEstadoContratoDto) {
    const contrato = await this.leerContratoCrud(id);
    const unidad = Number(contrato.unidad_ejecutora_id);
    const registroActual = await this.leerEstadoActual(contrato.id);
    const actual = registroActual
      ? Number(registroActual.estado_interno_parametro_id)
      : null;
    // Desde FIRMADO_ORDENADOR o FIRMADO_CONTRATISTA (Rectoría) la transición depende de
    // quién firmó en la ronda (C15–C17): solo entonces se lee el historial.
    const historial = requiereHistorial(unidad, actual)
      ? await this.leerHistorialEstadosInternos(contrato.id)
      : undefined;
    // Firma registrada sin su paso automático (falló C17, E9 o E18): se completa antes de validar.
    const reintento = await this.completarCierrePendiente(
      contrato,
      cambio,
      registroActual,
      historial,
    );
    if (reintento) return reintento;
    // Antes de asignar el número o escribir: la transición debe figurar en la
    // máquina de estados de la unidad ejecutora del contrato (#428).
    this.validarTransicion(contrato, cambio, actual, historial);
    let numeroContrato: string | null = contrato.numero_contrato || null;
    const suscrito = environment.ESTADOS_GENERALES.SUSCRITO;
    const fecha =
      cambio.estado_parametro_id === suscrito &&
      Number(registroActual?.estado_parametro_id) !== suscrito
        ? { fecha_suscripcion: `${fechaDelDia(ZONA_HORARIA_FECHAS)}T00:00:00Z` }
        : {};

    if (cambio.estado_parametro_id === suscrito && !numeroContrato) {
      numeroContrato = await this.asignarNumero(contrato, fecha);
    } else if ('fecha_suscripcion' in fecha) {
      await this.escribirCrud(() =>
        this.gestionContractualCrud.put(
          `${RECURSOS_CRUD.contratoGeneral}/${id}`,
          fecha,
        ),
      );
    }

    const data = await this.escribirCrud(() =>
      this.gestionContractualCrud.post(`${RECURSOS_CRUD.estadoContrato}/`, {
        ...cambio,
        contrato_general_id: { id },
      }),
    );
    const cierre = await this.registrarCierreTrasFirma(contrato, cambio);
    return {
      estado: data?.Data ?? null,
      numero_contrato: numeroContrato,
      ...(cierre && { cierre }),
    };
  }

  /**
   * Paso automático tras una firma, en la misma solicitud y a nombre de quien firmó:
   * - Rectoría (C17): si con la firma la ronda tiene las dos firmas, MINUTA_APROBADA.
   * - IDEXUD: tras la firma del contratista, EN_VALIDACION_FIRMA_SUPERVISOR (E9); tras la
   *   del jefe, MINUTA_APROBADA (E18).
   * Devuelve el estado registrado (`cierre` en la respuesta), o `null` si no aplica.
   */
  private async registrarCierreTrasFirma(
    contrato: any,
    cambio: RegistrarEstadoContratoDto,
  ): Promise<{
    estado_interno_parametro_id: number;
    estado_parametro_id: number;
  } | null> {
    const unidad = Number(contrato.unidad_ejecutora_id);
    const firma = cambio.estado_interno_parametro_id;
    if (!puedeCerrarseTrasFirma(unidad, firma)) return null;

    // Solo Rectoría depende de las firmas de la ronda; en IDEXUD basta la firma.
    const historial = requiereHistorial(unidad, firma)
      ? await this.leerHistorialEstadosInternos(contrato.id)
      : [firma];
    // El historial ya trae la firma recién registrada; se asegura por si llega sin ella.
    const conFirma =
      historial[historial.length - 1] === firma ? historial : [...historial, firma];
    const transicion = cierreTrasFirma(unidad, firma, conFirma);
    if (!transicion) return null;

    await this.escribirCierre(contrato.id, transicion, cambio);
    return {
      estado_interno_parametro_id: transicion.destino,
      estado_parametro_id: transicion.estadoGeneral,
    };
  }

  /**
   * Paso automático pendiente: el contrato quedó en la firma porque falló el registro del
   * paso que la sigue (C17 de Rectoría con las dos firmas de la ronda; E9 o E18 de IDEXUD).
   * Desde ese estado la tabla no permite ningún otro cambio, así que el MID registra ahora
   * el paso, a nombre de quien firmó:
   * - si la solicitud repite esa firma (el reintento del mismo botón), responde como una firma
   *   exitosa, con el paso en `cierre`;
   * - con cualquier otra solicitud, responde 409 indicando en qué estado quedó el contrato.
   * Devuelve `null` si el contrato no tiene un paso pendiente.
   */
  private async completarCierrePendiente(
    contrato: any,
    cambio: RegistrarEstadoContratoDto,
    registro: any | null,
    historial: number[] | undefined,
  ): Promise<any | null> {
    const unidad = Number(contrato.unidad_ejecutora_id);
    const actual = registro
      ? Number(registro.estado_interno_parametro_id)
      : null;
    if (!puedeCerrarseTrasFirma(unidad, actual)) return null;
    // Rectoría ya leyó el historial (requiereHistorial); IDEXUD no lo necesita.
    const transicion = cierreTrasFirma(unidad, actual, historial ?? [actual]);
    if (!transicion) return null;

    this.logger.warn(
      `El contrato ${contrato.id} tenía la firma sin su paso automático (${transicion.destino}); se registra ahora`,
    );
    await this.escribirCierre(contrato.id, transicion, {
      usuario_id: Number(registro.usuario_id),
      usuario_rol: registro.usuario_rol,
    });
    const cierre = {
      estado_interno_parametro_id: transicion.destino,
      estado_parametro_id: transicion.estadoGeneral,
    };

    const repiteLaFirma =
      cambio.estado_interno_parametro_id === actual &&
      cambio.usuario_rol === registro.usuario_rol;
    if (repiteLaFirma) {
      return {
        estado: await this.leerEstadoActual(contrato.id),
        numero_contrato: contrato.numero_contrato || null,
        cierre,
      };
    }
    throw new HttpException(
      {
        Success: false,
        Status: HttpStatus.CONFLICT,
        Message:
          transicion.destino === environment.ESTADOS_INTERNOS.MINUTA_APROBADA
            ? 'El contrato ya tenía las dos firmas: se completó su aprobación (Minuta aprobada). ' +
              'Actualice la consulta.'
            : 'El contrato ya tenía la firma del contratista: pasó a validación de firma del ' +
              'supervisor. Actualice la consulta.',
        Data: null,
      },
      HttpStatus.CONFLICT,
    );
  }

  /**
   * Escribe el cierre solo si el contrato sigue en la firma: si otra solicitud ya lo registró
   * o el contrato ya avanzó, no escribe. Si el CRUD no respondió o respondió 5xx, lo intenta
   * una vez más, con la misma comprobación (el primer intento pudo quedar registrado). El
   * error que no se reintenta, o el del reintento, se propaga tal como lo envió el CRUD
   * (status y cuerpo de su customerror), igual que en el resto de escrituras.
   */
  private async escribirCierre(
    contratoId: number,
    transicion: TransicionEstado,
    cambio: Pick<RegistrarEstadoContratoDto, 'usuario_id' | 'usuario_rol'>,
  ): Promise<void> {
    const escribir = async () => {
      const actual = await this.leerEstadoInternoActual(contratoId);
      if (!transicion.origen.includes(actual)) return;
      await this.escribirCrud(() =>
        this.gestionContractualCrud.post(`${RECURSOS_CRUD.estadoContrato}/`, {
          estado_parametro_id: transicion.estadoGeneral,
          estado_interno_parametro_id: transicion.destino,
          usuario_id: cambio.usuario_id,
          usuario_rol: cambio.usuario_rol,
          contrato_general_id: { id: contratoId },
        }),
      );
    };
    try {
      await escribir();
      return;
    } catch (error) {
      const rechazoDelCrud =
        error instanceof HttpException && error.getStatus() < 500;
      if (rechazoDelCrud) throw this.cierreNoRegistrado(contratoId, error);
      this.logger.warn(
        `No se registró el cierre automático del contrato ${contratoId}; se reintenta: ` +
          `${error?.message}`,
      );
    }
    try {
      await escribir();
    } catch (error) {
      throw this.cierreNoRegistrado(contratoId, error);
    }
  }

  /** Deja en el log el contrato sin el paso automático y devuelve el mismo error, sin cambiarlo. */
  private cierreNoRegistrado(contratoId: number, error: any): any {
    this.logger.error(
      `El contrato ${contratoId} quedó con la firma sin su paso automático: ${error?.message}`,
    );
    return error;
  }

  /**
   * Valida el cambio contra la máquina de estados desde el estado interno actual
   * del contrato: 422 si la unidad no tiene flujo, 409 si el estado actual no
   * permite ese destino (o cambió antes de esta solicitud) y 403 si el rol no
   * está autorizado. El controlador ya comprobó que el rol es del usuario según
   * su token.
   */
  private validarTransicion(
    contrato: any,
    cambio: RegistrarEstadoContratoDto,
    actual: number | null,
    historial: number[] | undefined,
  ): void {
    const unidad = Number(contrato.unidad_ejecutora_id);
    const validacion = validarCambioEstado(
      unidad,
      actual,
      cambio.estado_interno_parametro_id,
      cambio.estado_parametro_id,
      cambio.usuario_rol,
      historial,
    );
    // Sin strictNullChecks, `in` es lo que estrecha la unión.
    if (!('motivo' in validacion)) return;

    const respuestas = {
      unidad: [
        HttpStatus.UNPROCESSABLE_ENTITY,
        `La unidad ejecutora ${unidad} no tiene un flujo de aprobación definido`,
      ],
      estado: [
        HttpStatus.CONFLICT,
        'El estado actual del contrato no permite este cambio. Actualice la consulta e intente de nuevo',
      ],
      rol: [
        HttpStatus.FORBIDDEN,
        `El rol ${cambio.usuario_rol} no puede realizar este cambio de estado en el contrato`,
      ],
    } as const;
    const [status, mensaje] = respuestas[validacion.motivo];
    this.logger.warn(
      `Cambio de estado rechazado (${validacion.motivo}): contrato ${contrato.id}, ` +
        `unidad ${unidad}, actual ${actual}, destino ${cambio.estado_interno_parametro_id}, ` +
        `rol ${cambio.usuario_rol}`,
    );
    throw new HttpException(
      { Success: false, Status: status, Message: mensaje, Data: null },
      status,
    );
  }

  /** Estado interno actual del contrato, o `null` si aún no tiene estados. */
  private async leerEstadoInternoActual(id: number): Promise<number | null> {
    const actual = await this.leerEstadoActual(id);
    return actual ? Number(actual.estado_interno_parametro_id) : null;
  }

  /** Registro del estado actual del contrato (con quién lo registró), o `null`. */
  private async leerEstadoActual(id: number): Promise<any | null> {
    const data = await this.escribirCrud(() =>
      this.gestionContractualCrud.get(`${RECURSOS_CRUD.estadoContrato}/`, {
        params: {
          query: `contrato_general_id.id:${id},actual:true,activo:true`,
          sortby: 'fecha_creacion,id',
          order: 'desc',
          limit: 1,
        },
      }),
    );
    const estados: any[] = Array.isArray(data?.Data) ? data.Data : [];
    return estados.find((e) => e?.estado_interno_parametro_id) ?? null;
  }

  /** Estados internos del contrato, del más antiguo al más reciente. */
  private async leerHistorialEstadosInternos(id: number): Promise<number[]> {
    const data = await this.escribirCrud(() =>
      this.gestionContractualCrud.get(`${RECURSOS_CRUD.estadoContrato}/`, {
        params: {
          query: `contrato_general_id.id:${id},activo:true`,
          sortby: 'fecha_creacion,id',
          order: 'asc',
          limit: 0,
        },
      }),
    );
    const estados: any[] = Array.isArray(data?.Data) ? data.Data : [];
    return estados
      .map((e) => Number(e?.estado_interno_parametro_id))
      .filter((id) => Number.isInteger(id) && id > 0);
  }

  private async leerContratoCrud(id: number): Promise<any> {
    const data = await this.escribirCrud(() =>
      this.gestionContractualCrud.get(`${RECURSOS_CRUD.contratoGeneral}/${id}`),
    );
    if (!data?.Data) {
      throw new NotFoundException(`No se encontró el contrato con id ${id}`);
    }
    return data.Data;
  }

  // Si el número choca con otro (409 de la restricción única), recalcula y
  // reintenta una sola vez con el siguiente disponible. `adicionales` va en el mismo PUT.
  private async asignarNumero(
    contrato: any,
    adicionales: Record<string, unknown> = {},
  ): Promise<string> {
    const unidad = Number(contrato.unidad_ejecutora_id);
    const vigenciaId = Number(contrato.vigencia_id);
    if (!Number.isInteger(vigenciaId) || vigenciaId <= 0) {
      throw this.solicitudInvalida(
        'El contrato no tiene vigencia_id: no se puede asignar el número de contrato',
      );
    }
    const formato = await this.obtenerFormatoNumero(unidad);
    if (!formato) {
      throw this.solicitudInvalida(
        `La unidad ejecutora ${unidad} no tiene prefijo de número de contrato`,
      );
    }

    const suscrito = environment.ESTADOS_GENERALES.SUSCRITO;
    let consecutivo =
      (await this.contarNumeros(unidad, vigenciaId, suscrito)) + 1;
    for (let intento = 0; ; intento++) {
      const numero = `${formato.prefijo}${consecutivo}${formato.sufijo}`;
      try {
        await this.escribirCrud(() =>
          this.gestionContractualCrud.put(
            `${RECURSOS_CRUD.contratoGeneral}/${contrato.id}`,
            { numero_contrato: numero, ...adicionales },
          ),
        );
        return numero;
      } catch (error) {
        const choque =
          error instanceof HttpException && error.getStatus() === HttpStatus.CONFLICT;
        if (!choque || intento > 0) throw error;
        const recontado =
          (await this.contarNumeros(unidad, vigenciaId, suscrito)) + 1;
        consecutivo = Math.max(recontado, consecutivo + 1);
      }
    }
  }

  async crearContrato(body: Record<string, any>): Promise<any> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw this.solicitudInvalida(
        'El cuerpo de la solicitud debe ser un objeto válido',
      );
    }
    const unidadId = Number(body.unidad_ejecutora_id);
    if (!Number.isInteger(unidadId) || unidadId <= 0) {
      throw this.solicitudInvalida(
        'unidad_ejecutora_id es obligatorio y debe ser un entero positivo',
      );
    }

    return this.escribirCrud(() =>
      this.gestionContractualCrud.post(RECURSOS_CRUD.contratoGeneral, body),
    );
  }

  async actualizarContrato(id: number, body: Record<string, any>): Promise<any> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw this.solicitudInvalida(
        'El cuerpo de la solicitud debe ser un objeto válido',
      );
    }
    if (
      body.unidad_ejecutora_id !== undefined &&
      body.unidad_ejecutora_id !== null
    ) {
      const unidadId = Number(body.unidad_ejecutora_id);
      if (!Number.isInteger(unidadId) || unidadId <= 0) {
        throw this.solicitudInvalida(
          'unidad_ejecutora_id debe ser un entero positivo',
        );
      }
    }

    return this.escribirCrud(() =>
      this.gestionContractualCrud.put(
        `${RECURSOS_CRUD.contratoGeneral}/${id}`,
        body,
      ),
    );
  }

  private solicitudInvalida(mensaje: string): BadRequestException {
    return new BadRequestException({
      Success: false,
      Status: HttpStatus.BAD_REQUEST,
      Message: mensaje,
      Data: null,
    });
  }

  // Los errores HTTP del CRUD se propagan con su status y su cuerpo.
  private async escribirCrud<T = any>(
    peticion: () => Promise<RespuestaServicio<T>>,
  ): Promise<T> {
    try {
      return validarRespuesta(await peticion());
    } catch (error) {
      if (error instanceof ErrorServicio && error.respondio) {
        throw new HttpException(error.data, error.status);
      }
      throw error;
    }
  }
}
