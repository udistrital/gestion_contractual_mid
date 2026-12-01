import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { aCuerpoCrud } from '../utils/query-crud.utils';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';

@Injectable()
export class CargueMasivoService {
  constructor(private readonly configService: ConfigService) {}

  crearEstructura(base64data: string, complement: Object): any {
    return {
      base64data: base64data,
      // El serverless llama al CRUD con service + endpoint: va con su versión.
      service: new GestionContractualCrudService(this.configService).urlBase(),
      endpoint: RECURSOS_CRUD.especificacionTecnica,
      complement: aCuerpoCrud(complement),
      structure: {
        descripcion: {
          file_name_column: 'Descripción',
          required: true,
        },
        cantidad: {
          file_name_column: 'Cantidad',
          required: true,
          parse: 'int',
        },
        valor_unitario: {
          file_name_column: 'Valor Unitario',
          required: true,
          parse: 'int',
        },
        valor_total: {
          file_name_column: 'Valor Total',
          required: true,
          parse: 'int',
        },
      },
    };
  }
}
