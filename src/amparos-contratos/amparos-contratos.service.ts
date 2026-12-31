import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { StandardResponse } from '../interfaces/responses.interface';
import { environment } from 'src/environments/environment';
import { ParametroService } from 'src/parametro/parametro.service';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import {
  esNoAutorizado,
  validarRespuestaAutenticada,
} from '../services/respuesta-servicio';
import { aFormaConsumidores, aQueryCrud } from '../utils/query-crud.utils';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';

@Injectable()
export class AmparosContratosService {
  private readonly logger = new Logger(AmparosContratosService.name);

  readonly tipoParametroAmparos = environment.TIPOS_PARAMETRO.AMPARO;

  constructor(
    private readonly parametrosCrud: ParametroService,
    private readonly gestionContractualCrud: GestionContractualCrudService,
  ) {}
  
  async getAmparosByContratoId(contratoId: number): Promise<any[]> {
    try {
      // gestion_contractual_crud no expone amparos/contrato/:id; se filtra por
      // contrato y se excluyen los amparos inactivos (soft delete).
      const amparosResponse = validarRespuestaAutenticada(
        await this.gestionContractualCrud.get<StandardResponse<any>>(RECURSOS_CRUD.amparoPoliza, {
          params: {
            ...aQueryCrud({ contrato_general_id: contratoId, activo: true }),
            limit: 0,
          },
          reintentos: true,
        }),
      );

      const amparos = amparosResponse?.Data;
      if (!Array.isArray(amparos) || amparos.length === 0) {
        throw new NotFoundException(
          `No se encontraron amparos para el contrato ${contratoId}`,
        );
      }

      const amparosMap = await this.parametrosCrud.getParametrosIndexados(
        [this.tipoParametroAmparos.toString()]
      );

      return amparos.map((amparo: any) => ({
        ...aFormaConsumidores(amparo),
        amparo: amparosMap.get(this.tipoParametroAmparos)?.get(amparo.amparo_id)?.Nombre ?? null,
      }));
    } catch (error) {
    if (esNoAutorizado(error)) throw error;
    this.logger.error(
      `Error al consultar amparos del contrato ${contratoId}:`,
      error,
    );

    if (error instanceof NotFoundException) {
      throw error;
    }

    throw new InternalServerErrorException(
      'Error al consultar amparos del contrato',
    );
  }
  }
}
