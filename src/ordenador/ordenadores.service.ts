import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import { OrdenadorSupervisorMidService } from '../services/ordenador-supervisor-mid.service';
import {
  ErrorServicio,
  esNoAutorizado,
  validarRespuesta,
  validarRespuestaAutenticada,
} from '../services/respuesta-servicio';
import { aFormaConsumidores, aQueryCrud } from '../utils/query-crud.utils';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';

interface ContratoResponse {
  Status: string;
  Data: any;
}

@Injectable()
export class OrdenadoresService {
  private readonly logger = new Logger(OrdenadoresService.name);

  constructor(
    private readonly gestionContractualCrud: GestionContractualCrudService,
    private readonly ordenadorSupervisorMid: OrdenadorSupervisorMidService,
  ) {}

  async consultarInfoSupervisorContrato(id: number): Promise<any> {
    try {
      const response = validarRespuestaAutenticada(
        await this.gestionContractualCrud.get<ContratoResponse>(
          `${RECURSOS_CRUD.ordenador}/`,
          {
            params: { ...aQueryCrud({ contrato_general_id: id }), limit: 1 },
            reintentos: true,
          },
        ),
      );

      // El CRUD responde una lista: el ordenador del contrato es el primero.
      if (!response?.Data?.[0]) {
        this.logger.warn(`Respuesta inválida para el contrato ${id}`);
        throw new NotFoundException(
          `No se ha encontrado info del supervisor para el contrato con ID ${id} o respuesta inválida`,
        );
      }

      // contrato_general_id llega como objeto; se deja como id.
      const ordenaodorBase = aFormaConsumidores(response.Data[0]);

      const ordenadorDetalleResponse = validarRespuesta(
        await this.ordenadorSupervisorMid.get<ContratoResponse>(
          `/rol-ordenador/actual?rol=${ordenaodorBase.ordenador_argo_id}`,
          { reintentos: true },
        ),
      );

      if (
        !ordenadorDetalleResponse?.Data ||
        !Array.isArray(ordenadorDetalleResponse.Data)
      ) {
        this.logger.warn(
          `Respuesta inválida al consultar detalles del supervisor con documento ${ordenaodorBase.documento}`,
        );
        throw new NotFoundException(
          `No se encontraron detalles para el supervisor con documento ${ordenaodorBase.documento}`,
        );
      }

      const ordenadorData = ordenadorDetalleResponse.Data[0];

      const ordenadorCompleto = {
        id: ordenaodorBase.id,
        contrato: ordenaodorBase.contrato_general_id,
        nombre_ordenador: ordenadorData.nombre_ordenador,
        rol_ordenador: ordenadorData.rol_nombre,
        fecha_incio: ordenadorData.fecha_inicio,
        fecha_fin: ordenadorData.fecha_fin,
      };

      return ordenadorCompleto;
    } catch (error: any) {
      // Contrato sin ordenador: 404, como en develop (antes lo respondía el CRUD).
      if (error instanceof NotFoundException) {
        throw error;
      }
      if (esNoAutorizado(error)) throw error;
      if (error instanceof ErrorServicio) {
        if (error.status === 404) {
          throw new NotFoundException(
            `Info de supervisor para el contrato con ID ${id} no encontrado`,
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

  async getSupervisorData(id: number): Promise<any> {
    this.logger.log(`Consultando supervisor para el contrato con ID ${id}`);
    try {
      return await this.consultarInfoSupervisorContrato(id);
    } catch (error) {
      this.logger.error(`Error en getSupervisorData para ID ${id}:`, error);
      throw error;
    }
  }
}
