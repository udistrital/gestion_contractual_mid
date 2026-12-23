import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import { MetodoHttp, OpcionesSolicitud } from '../services/servicio-http.base';
import {
  ErrorServicio,
  NoAutorizadoException,
  validarRespuesta,
} from '../services/respuesta-servicio';
import {
  aCuerpoCrud,
  aFormaConsumidores,
  aQueryCrud,
} from '../utils/query-crud.utils';

interface PeticionCrud extends OpcionesSolicitud {
  method: MetodoHttp;
  url: string;
}

export interface RespuestaCrud {
  status: number;
  body: any;
}

// Intermediario entre el MF y gestion_contractual_crud para pólizas y amparos
// (#360). Traduce filtro, cuerpo y respuesta entre la forma que usan el MF y
// minuta_contractual_mid y la del CRUD.
@Injectable()
export class PolizasService {
  private readonly logger = new Logger(PolizasService.name);

  constructor(
    private readonly gestionContractualCrud: GestionContractualCrudService,
  ) {}

  consultar(ruta: string, params: Record<string, any>): Promise<RespuestaCrud> {
    const { query, sortBy, orderBy, limit, offset, include } = params;
    return this.reenviar(
      {
        method: 'get',
        url: ruta,
        params: {
          ...aQueryCrud(this.leerFiltro(query), { sortBy, orderBy }),
          // Relaciones de la póliza: amparos, estados.
          ...(include && { include }),
          limit,
          offset,
        },
      },
      true,
    );
  }

  crear(ruta: string, body: any): Promise<RespuestaCrud> {
    return this.reenviar({
      method: 'post',
      url: ruta,
      payload: aCuerpoCrud(body),
    });
  }

  // El CRUD registra de a uno. Responde Status 201 con los creados, o Status 206
  // con { creados, errores } si falla una parte.
  async crearAmparos(ruta: string, amparos: any): Promise<RespuestaCrud> {
    if (!Array.isArray(amparos)) {
      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.BAD_REQUEST,
          Message: 'El cuerpo debe ser un arreglo de amparos',
          Data: null,
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const creados: unknown[] = [];
    const errores: { amparo: unknown; error: string }[] = [];
    for (const amparo of amparos) {
      try {
        const { body } = await this.crear(ruta, amparo);
        creados.push(body.Data);
      } catch (error) {
        // Si todavía no se creó ninguno, un 401 del CRUD detiene el lote y
        // responde 401 (#439). Si ya se creó alguno, sigue como antes (206).
        if (creados.length === 0 && this.esRechazoDeAutenticacion(error)) {
          throw new NoAutorizadoException('gestion_contractual_crud');
        }
        errores.push({ amparo, error: this.mensajeDeError(error) });
      }
    }

    if (errores.length > 0) {
      return {
        status: HttpStatus.PARTIAL_CONTENT,
        body: {
          Success: true,
          Status: HttpStatus.PARTIAL_CONTENT,
          Message: 'Algunos amparos no pudieron ser creados',
          Data: { creados, errores },
        },
      };
    }

    return {
      status: HttpStatus.CREATED,
      body: {
        Success: true,
        Status: HttpStatus.CREATED,
        Message: 'Amparos creados',
        Data: creados,
        Metadata: { total: creados.length },
      },
    };
  }

  private esRechazoDeAutenticacion(error: unknown): boolean {
    return (
      error instanceof HttpException &&
      error.getStatus() === HttpStatus.UNAUTHORIZED
    );
  }

  private mensajeDeError(error: unknown): string {
    const respuesta = error instanceof HttpException ? error.getResponse() : null;
    return (respuesta as any)?.Message ?? (error as Error)?.message ?? String(error);
  }

  actualizar(ruta: string, id: number, body: any): Promise<RespuestaCrud> {
    return this.reenviar({
      method: 'put',
      url: `${ruta}/${id}`,
      payload: aCuerpoCrud(body),
    });
  }

  eliminar(ruta: string, id: number): Promise<RespuestaCrud> {
    return this.reenviar({ method: 'delete', url: `${ruta}/${id}` });
  }

  private leerFiltro(query?: string): Record<string, unknown> {
    if (!query) return {};
    try {
      return JSON.parse(query);
    } catch {
      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.BAD_REQUEST,
          Message: 'El filtro query debe ser un JSON válido',
          Data: null,
        },
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // El MF espera Status como número.
  private aRespuestaConsumidores(cuerpo: any): any {
    const { Data, Status } = cuerpo;
    return {
      ...cuerpo,
      ...(Status !== undefined && { Status: Number(Status) }),
      Data: Array.isArray(Data)
        ? Data.map(aFormaConsumidores)
        : Data && typeof Data === 'object'
          ? aFormaConsumidores(Data)
          : Data,
    };
  }

  // Solo los GET se reintentan: repetir un POST/PUT/DELETE podría duplicar
  // escrituras en el CRUD.
  private async reenviar(
    { method, url, ...opciones }: PeticionCrud,
    reintentar = false,
  ): Promise<RespuestaCrud> {
    try {
      const respuesta = await this.gestionContractualCrud.enviar(method, url, {
        ...opciones,
        reintentos: reintentar,
      });
      const data = validarRespuesta(respuesta);

      return {
        status: respuesta.status,
        body: this.aRespuestaConsumidores(data),
      };
    } catch (error) {
      // 401 del CRUD (#439): formato del MID, sin el cuerpo del CRUD.
      if (
        error instanceof ErrorServicio &&
        error.respondio &&
        error.status === HttpStatus.UNAUTHORIZED
      ) {
        throw new NoAutorizadoException('gestion_contractual_crud');
      }
      // Error HTTP del CRUD (400, 404, 500...): se propaga tal cual.
      if (error instanceof ErrorServicio && error.respondio) {
        throw new HttpException(error.data, error.status);
      }

      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Error al consultar gestion_contractual_crud (${method.toUpperCase()} ${url}): ${message}`,
      );

      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.INTERNAL_SERVER_ERROR,
          Message: 'Error al comunicarse con gestion_contractual_crud',
          Data: null,
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

}
