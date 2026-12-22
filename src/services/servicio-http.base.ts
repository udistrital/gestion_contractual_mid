import { HttpStatus, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosError, Method } from 'axios';
import { authorizationDeLaSolicitud } from '../contexto-solicitud/contexto-solicitud';
import {
  ErrorConfiguracionUrl,
  normalizarBase,
  unirUrl,
  versionDistinta,
} from '../utils/url.utils';

// Respuesta común de todos los servicios externos.
// - status: código HTTP de la respuesta; si no hubo respuesta, 504 por timeout
//   y 502 en otro caso; 500 si falta la configuración.
// - data: cuerpo tal como lo envió el servicio (con su sobre Success, Status,
//   Data si lo tiene). En un rechazo HTTP trae el cuerpo del error, si lo hay.
// - error: null si la petición salió bien; si no, un mensaje neutro que no
//   expone host, puerto ni URL.
export interface RespuestaServicio<T = any> {
  status: number;
  data: T | null;
  error: string | null;
}

export interface ConfiguracionServicio {
  // Variable de entorno con la URL base del servicio.
  claveEntorno: string;
  // Nombre legible para mensajes y logs. Ej.: 'parámetros'.
  nombre: string;
  // Versión que requiere el servicio ('v1'). Se agrega si la variable no la trae.
  version?: string;
  // Tiempo máximo de espera en ms. Sin valor, el de axios (sin límite).
  timeout?: number;
  // Reenvía el Authorization de la petición en curso (#439). Por defecto no se
  // reenvía; un Authorization pasado en opciones.headers tiene prioridad.
  reenviaToken?: boolean;
}

export interface OpcionesSolicitud {
  // Parámetros de consulta. axios los codifica y los une a la consulta que ya
  // traiga el endpoint.
  params?: Record<string, any>;
  // Cuerpo de POST y PUT.
  payload?: any;
  headers?: Record<string, string>;
  // Reintenta los fallos transitorios (sin respuesta o 5xx) con espera
  // exponencial, como fetchWithRetry. Solo aplica a GET.
  reintentos?: boolean;
}

export type MetodoHttp = Extract<Method, 'get' | 'post' | 'put' | 'delete'>;

const REINTENTOS = 3;
const ESPERA_INICIAL_MS = 1000;

// Clase base de la capa de servicios. Cada servicio externo la extiende y
// expone solo los métodos que usa (getAll, getOne, post, put, delete), que
// delegan en `solicitar`.
//
// Usa el axios global y no axios.create: el mock de acta de inicio de
// minuta_contractual_mid reemplaza axios.defaults.adapter al iniciar el
// módulo, y una instancia creada antes no lo vería.
export abstract class ServicioHttpBase {
  protected readonly logger: Logger;
  private avisoVersionEmitido = false;

  // Espera inicial entre reintentos. Las pruebas la pueden bajar.
  protected esperaReintentoMs = ESPERA_INICIAL_MS;

  protected constructor(
    protected readonly configService: ConfigService,
    protected readonly configuracion: ConfiguracionServicio,
  ) {
    this.logger = new Logger(this.constructor.name);
  }

  // Base normalizada (con la versión requerida y sin barra final). Se lee en
  // cada petición: la variable puede definirse después de crear el servicio,
  // como en las pruebas e2e.
  protected baseUrl(): string {
    const { claveEntorno, version } = this.configuracion;
    const base = this.configService.get<string>(claveEntorno);
    const normalizada = normalizarBase(base, version);

    const distinta = versionDistinta(base, version);
    if (distinta && !this.avisoVersionEmitido) {
      this.avisoVersionEmitido = true;
      this.logger.warn(
        `servicio=${this.configuracion.nombre} variable=${claveEntorno} ` +
          `trae la versión ${distinta} y el servicio requiere ${version}; ` +
          'se usa la variable tal cual',
      );
    }
    return normalizada;
  }

  protected async solicitar<T = any>(
    metodo: MetodoHttp,
    endpoint: string,
    opciones: OpcionesSolicitud = {},
  ): Promise<RespuestaServicio<T>> {
    let url: string;
    try {
      url = unirUrl(this.baseUrl(), endpoint);
    } catch (error) {
      this.registrarFallo(metodo, 'configuracion', '', 500, error);
      return this.fallo(500, null, this.mensajes().configuracion);
    }

    // Se arman una vez: los reintentos usan las mismas cabeceras.
    const headers = this.cabecerasSalida(opciones.headers);
    const peticion = () =>
      axios.request<T>({
        method: metodo,
        url,
        params: opciones.params,
        data: opciones.payload,
        headers,
        timeout: this.configuracion.timeout,
      });

    try {
      // Solo los GET se reintentan: repetir un POST, PUT o DELETE podría
      // duplicar escrituras en el servicio destino.
      const reintentar = opciones.reintentos && metodo === 'get';
      const respuesta = reintentar
        ? await this.conReintentos(peticion)
        : await peticion();
      return {
        status: respuesta.status,
        data: respuesta.data ?? null,
        error: null,
      };
    } catch (error) {
      return this.traducirError(metodo, url, error);
    }
  }

  // Cabeceras de la petición saliente. Solo los servicios con reenviaToken
  // reciben el Authorization de la petición en curso, y solo si el consumidor no
  // pasó uno propio. Sin token en la petición, no se agrega nada.
  private cabecerasSalida(
    explicitas?: Record<string, string>,
  ): Record<string, string> | undefined {
    if (!this.configuracion.reenviaToken) return explicitas;
    const traeAuthorization = Object.keys(explicitas ?? {}).some(
      (nombre) => nombre.toLowerCase() === 'authorization',
    );
    if (traeAuthorization) return explicitas;
    const authorization = authorizationDeLaSolicitud();
    if (!authorization) return explicitas;
    return { ...explicitas, Authorization: authorization };
  }

  // Convierte el error de axios en la respuesta común y deja un solo log con
  // la causa técnica.
  private traducirError(
    metodo: MetodoHttp,
    url: string,
    error: unknown,
  ): RespuestaServicio<any> {
    if (axios.isAxiosError(error)) {
      if (error.response) {
        this.registrarFallo(
          metodo,
          'rechazo-http',
          url,
          error.response.status,
          error,
        );
        return this.fallo(
          error.response.status,
          error.response.data ?? null,
          this.mensajes().conexion,
        );
      }
      const etapa = this.etapaSinRespuesta(error);
      this.registrarFallo(metodo, etapa, url, 0, error);
      // Sin respuesta del servicio externo: 504 si venció el tiempo, 502 en
      // otro caso.
      const status =
        etapa === 'timeout'
          ? HttpStatus.GATEWAY_TIMEOUT
          : HttpStatus.BAD_GATEWAY;
      return this.fallo(status, null, this.mensajes().conexion);
    }
    this.registrarFallo(metodo, 'procesamiento', url, 0, error);
    return this.fallo(500, null, this.mensajes().procesar);
  }

  private etapaSinRespuesta(error: AxiosError): string {
    if (
      error.code === AxiosError.ECONNABORTED ||
      error.code === AxiosError.ETIMEDOUT
    ) {
      return 'timeout';
    }
    if (error.code === AxiosError.ERR_CANCELED) return 'cancelacion';
    return 'transporte';
  }

  private async conReintentos<R>(peticion: () => Promise<R>): Promise<R> {
    let espera = this.esperaReintentoMs;
    for (let intento = 0; ; intento++) {
      try {
        return await peticion();
      } catch (error) {
        const transitorio =
          axios.isAxiosError(error) &&
          error.code !== AxiosError.ERR_CANCELED &&
          (!error.response || error.response.status >= 500);
        if (!transitorio || intento >= REINTENTOS) throw error;
        await new Promise((resolve) => setTimeout(resolve, espera));
        espera *= 2;
      }
    }
  }

  private fallo<T>(
    status: number,
    data: T | null,
    error: string,
  ): RespuestaServicio<T> {
    return { status, data, error };
  }

  private mensajes() {
    const { nombre } = this.configuracion;
    return {
      conexion: `No fue posible conectar con el servicio de ${nombre}`,
      procesar: `No fue posible procesar la respuesta del servicio de ${nombre}`,
      configuracion: `El servicio de ${nombre} no está configurado correctamente`,
    };
  }

  // Un log por fallo: servicio, método, etapa, host, puerto y estado remoto.
  // No incluye la ruta ni la consulta (pueden llevar documentos o filtros), ni
  // headers ni payload.
  private registrarFallo(
    metodo: MetodoHttp,
    etapa: string,
    url: string,
    status: number,
    causa: unknown,
  ): void {
    const { host, puerto } = this.hostPuerto(url);
    const detalle =
      causa instanceof ErrorConfiguracionUrl
        ? causa.message
        : axios.isAxiosError(causa)
          ? (causa.code ?? causa.message)
          : causa instanceof Error
            ? causa.name
            : 'desconocido';
    this.logger.error(
      `servicio=${this.configuracion.nombre} metodo=${metodo.toUpperCase()} ` +
        `etapa=${etapa} host=${host} puerto=${puerto} status=${status} causa=${detalle}`,
    );
  }

  private hostPuerto(url: string): { host: string; puerto: string } {
    try {
      const { hostname, port } = new URL(url);
      return { host: hostname, puerto: port };
    } catch {
      return { host: '', puerto: '' };
    }
  }
}
