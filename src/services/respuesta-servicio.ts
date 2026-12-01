import { RespuestaServicio } from './servicio-http.base';

// Ayudas para los consumidores que manejan las fallas con try/catch.

// Error con la respuesta de una petición fallida: status, data (cuerpo del
// error si el servicio respondió) y el mensaje neutro de la capa de servicios.
export class ErrorServicio<T = any> extends Error {
  readonly status: number;
  readonly data: T | null;

  constructor({ status, data, error }: RespuestaServicio<T>) {
    super(error ?? 'Error en el servicio externo');
    this.name = 'ErrorServicio';
    this.status = status;
    this.data = data;
  }

  // true si el servicio respondió con un rechazo HTTP que trae cuerpo; false
  // si no hubo respuesta o falta la configuración (data null).
  get respondio(): boolean {
    return this.data !== null;
  }
}

// Devuelve data de una respuesta exitosa o lanza ErrorServicio.
export const validarRespuesta = <T = any>(
  respuesta: RespuestaServicio<T>,
): T => {
  if (respuesta.error !== null) {
    throw new ErrorServicio(respuesta);
  }
  return respuesta.data as T;
};
