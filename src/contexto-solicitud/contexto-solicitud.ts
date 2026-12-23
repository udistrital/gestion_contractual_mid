import { AsyncLocalStorage } from 'node:async_hooks';
import type { IncomingHttpHeaders } from 'http';

// Datos de la petición en curso que la capa de servicios necesita sin
// recibirlos por parámetro. Hoy solo el Authorization del usuario, para
// reenviarlo a los servicios marcados con reenviaToken.
export interface ContextoSolicitud {
  readonly authorization?: string;
}

const almacenamiento = new AsyncLocalStorage<ContextoSolicitud>();

// Ejecuta fn con el contexto indicado. Todo el código asíncrono que inicie fn
// (await, Promise.all, reintentos) ve el mismo contexto, y peticiones
// simultáneas no comparten el suyo.
export function ejecutarConContexto<T>(
  contexto: ContextoSolicitud,
  fn: () => T,
): T {
  return almacenamiento.run(Object.freeze({ ...contexto }), fn);
}

// Authorization de la petición en curso, o undefined si no llegó o si el código
// no corre dentro de una petición (arranque, pruebas).
export function authorizationDeLaSolicitud(): string | undefined {
  return almacenamiento.getStore()?.authorization;
}

// Lee el Authorization tal como llegó (sin validarlo) o undefined si viene
// vacío. Si llega repetido, toma el primero.
export function leerAuthorization(
  headers: IncomingHttpHeaders = {},
): string | undefined {
  const valor = headers.authorization;
  const texto = Array.isArray(valor) ? valor[0] : valor;
  if (typeof texto !== 'string') return undefined;
  const limpio = texto.trim();
  return limpio ? limpio : undefined;
}
