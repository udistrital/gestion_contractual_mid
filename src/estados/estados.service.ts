import {
  Injectable,
  Logger,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { chunk, flatten } from 'lodash';
import {
  PaginatedResponse,
  ResponseMetadata,
  UsuarioResponse,
  ParametroBase,
} from '../interfaces/responses.interface';
import { BaseQueryParamsDto } from '../utils/query-params.base.dto';
import { ParametroService } from '../parametro/parametro.service';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import { TercerosCrudService } from '../services/terceros-crud.service';
import { validarRespuesta } from '../services/respuesta-servicio';
import { aQueryCrud } from '../utils/query-crud.utils';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';

@Injectable()
export class EstadosService {
  private readonly logger = new Logger(EstadosService.name);
  private readonly gestionContractualCrud: GestionContractualCrudService;
  private readonly tercerosCrud: TercerosCrudService;
  private readonly idsTipoParametro = {
    estadosGenerales: 137,
    estadosInternos: 141,
  } as const;

  constructor(
    private readonly configService: ConfigService,
    private readonly parametroService: ParametroService,
  ) {
    this.gestionContractualCrud = new GestionContractualCrudService(
      this.configService,
    );
    this.tercerosCrud = new TercerosCrudService(this.configService);
  }

  private async obtenerEstadosPorTipoParametro(): Promise<
    Map<number, Map<number, ParametroBase>>
  > {
    return this.parametroService.getParametrosIndexados(
      Object.values(this.idsTipoParametro).map(String),
    );
  }

  private async transformarEstados(
    estados: any[],
    estadosPorTipoParametro: Map<number, Map<number, ParametroBase>>,
  ): Promise<any[]> {
    return await Promise.all(
      estados.map(async (estado) => {
        // El CRUD anida el contrato completo; el MF solo usa su id.
        const estadoTransformado = {
          ...estado,
          contrato_general_id:
            estado.contrato_general_id?.id ?? estado.contrato_general_id,
        };

        const estadosGenerales = estadosPorTipoParametro.get(
          this.idsTipoParametro.estadosGenerales,
        );
        if (
          estadosGenerales &&
          estadoTransformado.estado_parametro_id != null
        ) {
          estadoTransformado.estado_parametro_id =
            estadosGenerales.get(estadoTransformado.estado_parametro_id)
              ?.Nombre ?? estadoTransformado.estado_parametro_id;
        }

        const estadosInternos = estadosPorTipoParametro.get(
          this.idsTipoParametro.estadosInternos,
        );
        if (
          estadosInternos &&
          estadoTransformado.estado_interno_parametro_id != null
        ) {
          estadoTransformado.estado_interno_parametro_id =
            estadosInternos.get(estadoTransformado.estado_interno_parametro_id)
              ?.Nombre ?? estadoTransformado.estado_interno_parametro_id;
        }

        // Agregar nombre de usuario
        const usuarioId = estado?.usuario_id ?? null;
        if (usuarioId !== null) {
          const usuario = await this.consultarUsuario(usuarioId);
          if (!usuario) {
            this.logger.error('Error al consultar el usuario:', usuarioId);
            throw new Error('Error al consultar el terceros CRUD');
          }
          estadoTransformado.nombre_usuario = usuario.NombreCompleto;
        }
        return estadoTransformado;
      }),
    );
  }

  private async consultarUsuario(id: number): Promise<UsuarioResponse> {
    try {
      return validarRespuesta(
        await this.tercerosCrud.get<UsuarioResponse>(`tercero/${id}`),
      );
    } catch (error) {
      this.logger.error('Error al consultar el usuario:', error);
      return null;
    }
  }

  async getAll(
    queryParams: BaseQueryParamsDto,
  ): Promise<PaginatedResponse<any>> {
    try {
      const queryFilter = queryParams.queryFilter
        ? JSON.parse(`{${queryParams.queryFilter}}`)
        : {};
      const params = {
        ...aQueryCrud(queryFilter, queryParams),
        limit: queryParams.limit ?? 0,
        offset: queryParams.offset,
      };

      const response = validarRespuesta(
        await this.gestionContractualCrud.get<PaginatedResponse<any>>(
          `${RECURSOS_CRUD.estadoContrato}/`,
          { params, reintentos: true },
        ),
      );

      if (!response?.Data) {
        this.logger.warn(
          'Respuesta inválida al consultar los estados de los contratos',
        );
        throw new NotFoundException('Estados de los contratos no encontrados');
      }

      const estadosPorTipoParametro =
        await this.obtenerEstadosPorTipoParametro();

      const BATCH_SIZE = 25; // Reducido de 50 a 25 por las llamadas adicionales
      const batches = chunk(response.Data, BATCH_SIZE);
      const results = await Promise.all(
        batches.map((batch) =>
          this.transformarEstados(batch, estadosPorTipoParametro),
        ),
      );

      const metadata: ResponseMetadata = response.Metadata || {
        total: response.Data.length,
        limit: queryParams.limit || 10,
        offset: queryParams.offset || 0,
        currentPage:
          Math.floor((queryParams.offset || 0) / (queryParams.limit || 10)) + 1,
        totalPages: Math.ceil(response.Data.length / (queryParams.limit || 10)),
        hasNextPage:
          (queryParams.offset || 0) + (queryParams.limit || 10) <
          response.Data.length,
        hasPreviousPage: (queryParams.offset || 0) > 0,
      };

      return {
        Data: flatten(results),
        Metadata: metadata,
      };
    } catch (error: any) {
      this.logger.error('Error en getAll:', error);
      throw new InternalServerErrorException(
        `Error al consultar los estados de los contratos: ${error.message}`,
      );
    }
  }
}
