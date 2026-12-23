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

      const ordenadorData = await this.detalleOrdenador(ordenaodorBase);

      if (!ordenadorData) {
        this.logger.warn(
          `Respuesta inválida al consultar detalles del supervisor con documento ${ordenaodorBase.documento}`,
        );
        throw new NotFoundException(
          `No se encontraron detalles para el supervisor con documento ${ordenaodorBase.documento}`,
        );
      }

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

  /**
   * ordenador_argo_id es la llave del ordenador en ordenadores_supervisores
   * (ordenadores/{id}), la misma que lee la minuta (#450). Los contratos
   * guardados antes tienen el id del rol; como esos números también son llaves
   * de ordenadores antiguos, un valor que es un rol se toma como llave solo si
   * ese ordenador estaba vigente el día en que se guardó la fila. Si no, se
   * responde con el ordenador vigente del rol, como antes.
   */
  private async detalleOrdenador(fila: {
    ordenador_argo_id?: number | null;
    fecha_creacion?: string;
  }): Promise<any | null> {
    const valor = Number(fila.ordenador_argo_id);
    if (!Number.isFinite(valor) || valor <= 0) return null;

    const respuestaOrdenador =
      await this.ordenadorSupervisorMid.get<ContratoResponse>(
        `/ordenadores/${valor}`,
        { reintentos: true },
      );
    if (
      respuestaOrdenador.error !== null &&
      respuestaOrdenador.status !== 404
    ) {
      validarRespuesta(respuestaOrdenador);
    }
    const datos = respuestaOrdenador.data?.Data;
    const ordenador = (Array.isArray(datos) ? datos[0] : datos) ?? null;

    const roles = validarRespuesta(
      await this.ordenadorSupervisorMid.get<ContratoResponse>(
        '/rol-ordenador',
        { reintentos: true },
      ),
    )?.Data;
    const esRol =
      Array.isArray(roles) && roles.some((r: any) => Number(r?.id) === valor);

    const dia = (fecha: unknown) => String(fecha ?? '').slice(0, 10);
    const guardadoEl = dia(fila.fecha_creacion);
    const vigenteAlGuardar =
      !!ordenador &&
      !!guardadoEl &&
      dia(ordenador.fecha_inicio) <= guardadoEl &&
      guardadoEl <= (dia(ordenador.fecha_fin) || '9999-12-31');

    if (ordenador && (!esRol || vigenteAlGuardar)) return ordenador;
    if (!esRol) return null;

    // Formato anterior: el valor es el rol.
    const actual = validarRespuesta(
      await this.ordenadorSupervisorMid.get<ContratoResponse>(
        `/rol-ordenador/actual?rol=${valor}`,
        { reintentos: true },
      ),
    )?.Data;
    return Array.isArray(actual) ? (actual[0] ?? null) : null;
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
