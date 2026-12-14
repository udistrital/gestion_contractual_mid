import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { StandardResponse } from '../interfaces/responses.interface';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import {
  ErrorServicio,
  validarRespuesta,
} from '../services/respuesta-servicio';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';
import { ContratosTableroQueryDto } from './dto/tableros.dto';

@Injectable()
export class TablerosService {
  private readonly logger = new Logger(TablerosService.name);

  constructor(
    private readonly gestionContractualCrud: GestionContractualCrudService,
  ) {}

  // Metadatos de seguimiento de los contratos activos (solo Ids), calculados
  // por el CRUD en GET tableros/contratos.
  async getContratos(query: ContratosTableroQueryDto): Promise<any[]> {
    try {
      const response = validarRespuesta(
        await this.gestionContractualCrud.get<StandardResponse<any[]>>(
          RECURSOS_CRUD.tablerosContratos,
          {
            params: {
              vigencia_id: query.vigencia_id,
              unidad_ejecutora_id: query.unidad_ejecutora_id,
            },
            reintentos: true,
          },
        ),
      );
      // Sin contratos el CRUD responde Data: []; otra forma es una falla, no un tablero vacío
      if (!Array.isArray(response?.Data)) {
        throw new Error('Respuesta inválida de tableros/contratos');
      }
      return response.Data;
    } catch (error) {
      // Error HTTP del CRUD (400, 500...): se propaga tal cual.
      if (error instanceof ErrorServicio && error.respondio) {
        throw new HttpException(error.data, error.status);
      }

      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Error al consultar los contratos del tablero: ${message}`,
      );

      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.INTERNAL_SERVER_ERROR,
          Message: 'Error al consultar los contratos del tablero',
          Data: null,
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
