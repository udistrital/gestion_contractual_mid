import { HttpException, HttpStatus } from '@nestjs/common';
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

// Rechazo de autenticación de un servicio que recibe el token del usuario
// (#439): se responde 401 con el formato del MID, sin el cuerpo del servicio ni
// el token.
export class NoAutorizadoException extends HttpException {
  constructor(servicio: string) {
    const Message = `La solicitud no está autorizada en ${servicio}`;
    super(
      { Success: false, Status: HttpStatus.UNAUTHORIZED, Message, Data: null },
      HttpStatus.UNAUTHORIZED,
    );
    this.message = Message;
  }
}

export const esNoAutorizado = (
  error: unknown,
): error is NoAutorizadoException => error instanceof NoAutorizadoException;

// Como validarRespuesta, pero un 401 del servicio sale como NoAutorizadoException.
export const validarRespuestaAutenticada = <T = any>(
  respuesta: RespuestaServicio<T>,
  servicio = 'gestion_contractual_crud',
): T => {
  if (
    respuesta.error !== null &&
    respuesta.status === HttpStatus.UNAUTHORIZED
  ) {
    throw new NoAutorizadoException(servicio);
  }
  return validarRespuesta(respuesta);
};
