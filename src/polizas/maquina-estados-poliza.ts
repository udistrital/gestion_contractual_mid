import { environment } from 'src/environments/environment';
import { EVENTOS, ROLES } from '../contrato-general/maquina-estados';

/**
 * Máquina de estados del acta de aprobación de póliza (udistrital/argo_documentacion#447).
 *
 * Es independiente de la máquina de la minuta (`contrato-general/maquina-estados.ts`): la
 * póliza guarda sus estados en `estado_poliza` y el contrato no cambia de estado en este
 * flujo. Reutiliza sus roles, sus eventos y el mismo criterio de validación (unidad →
 * estado → rol), que el servicio traduce a 422, 409 y 403.
 *
 * Primera parte: solo Rectoría, con registrar, enviar-a-jefe y devolver. Aprobar, la
 * revisión del supervisor y el regreso al contratista faltan por definir: se agregan como
 * filas nuevas (y sus estados en `CODIGOS_ESTADO_POLIZA`).
 *
 * Las filas usan códigos y no ids: los estados aún no existen en Parámetros y sus ids se
 * leen de la configuración de cada ambiente (ver `configuracion-estados-poliza.ts`).
 */

const { UNIDADES_EJECUTORAS: UE } = environment;

export const CODIGOS_ESTADO_POLIZA = [
  'REGISTRADA',
  'EN_REVISION_JEFE',
  'DEVUELTA',
] as const;

export type CodigoEstadoPoliza = (typeof CODIGOS_ESTADO_POLIZA)[number];

export const EVENTOS_POLIZA = {
  /** Ocurre solo al crear la póliza (POST /polizas). */
  REGISTRAR: EVENTOS.REGISTRAR,
  ENVIAR_A_JEFE: EVENTOS.ENVIAR_A_JEFE,
  DEVOLVER: 'devolver',
} as const;

export type EventoPoliza = (typeof EVENTOS_POLIZA)[keyof typeof EVENTOS_POLIZA];

/** Eventos que acepta POST /polizas/estados. */
export const EVENTOS_CAMBIO_ESTADO_POLIZA: ReadonlyArray<EventoPoliza> = [
  EVENTOS_POLIZA.ENVIAR_A_JEFE,
  EVENTOS_POLIZA.DEVOLVER,
];

export interface TransicionPoliza {
  /** Estados de origen; `null` cuando la transición crea el primer estado de la póliza. */
  origen: Array<CodigoEstadoPoliza | null>;
  evento: EventoPoliza;
  /** Actividad del diagrama BPMN (#411). */
  actividad: string;
  /** Roles autorizados. */
  roles: string[];
  destino: CodigoEstadoPoliza;
  requiereMotivo?: boolean;
  /** El evento registra el acta firmada en documento_contrato. */
  requiereDocumento?: boolean;
}

const TRANSICIONES_POLIZA_RECTORIA: TransicionPoliza[] = [
  {
    origen: [null],
    evento: EVENTOS_POLIZA.REGISTRAR,
    actividad: 'Registrar póliza y generar acta de aprobación',
    roles: [ROLES.ABOGADO_RECTORIA],
    destino: 'REGISTRADA',
  },
  {
    origen: ['REGISTRADA', 'DEVUELTA'],
    evento: EVENTOS_POLIZA.ENVIAR_A_JEFE,
    actividad: 'Firmar acta y enviar a revisión del jefe',
    roles: [ROLES.ABOGADO_RECTORIA],
    destino: 'EN_REVISION_JEFE',
    requiereDocumento: true,
  },
  {
    origen: ['EN_REVISION_JEFE'],
    evento: EVENTOS_POLIZA.DEVOLVER,
    actividad: 'Revisar acta y devolver con observaciones',
    roles: [ROLES.JEFE_RECTORIA],
    destino: 'DEVUELTA',
    requiereMotivo: true,
  },
];

export const TRANSICIONES_POLIZA: {
  [unidadEjecutora: number]: TransicionPoliza[];
} = {
  [UE.RECTORIA]: TRANSICIONES_POLIZA_RECTORIA,
};

/**
 * Estados en los que la póliza no se puede editar (PUT /polizas/{id}): está en manos de
 * quien la revisa. Las pólizas sin estado (anteriores al flujo) se pueden editar.
 */
export const ESTADOS_POLIZA_SIN_EDICION: ReadonlyArray<CodigoEstadoPoliza> = [
  'EN_REVISION_JEFE',
];

/** Indica si la unidad ejecutora tiene el flujo del acta de póliza. */
export function tieneFlujoPoliza(unidadEjecutora: number): boolean {
  return (TRANSICIONES_POLIZA[unidadEjecutora] ?? []).length > 0;
}

/** Roles que registran la póliza en la unidad: los mismos que pueden editarla. */
export function rolesQueRegistran(unidadEjecutora: number): string[] {
  return (TRANSICIONES_POLIZA[unidadEjecutora] ?? [])
    .filter((t) => t.evento === EVENTOS_POLIZA.REGISTRAR)
    .flatMap((t) => t.roles);
}

export type ValidacionEventoPoliza =
  | { permitido: true; transicion: TransicionPoliza }
  | { permitido: false; motivo: 'unidad' | 'estado' | 'rol' };

/**
 * Valida un evento sobre la póliza desde su estado actual (`null` si no tiene), con el
 * mismo orden que `validarCambioEstado` de la minuta:
 * - `unidad`: la unidad ejecutora no tiene este flujo.
 * - `estado`: desde el estado actual no hay una fila con ese evento (no permitido o
 *   repetido: la póliza cambió de estado antes de esta solicitud).
 * - `rol`: la fila existe, pero el rol no está autorizado.
 */
export function validarEventoPoliza(
  unidadEjecutora: number,
  actual: CodigoEstadoPoliza | null,
  evento: string,
  rol: string,
): ValidacionEventoPoliza {
  const filas = TRANSICIONES_POLIZA[unidadEjecutora] ?? [];
  if (filas.length === 0) return { permitido: false, motivo: 'unidad' };

  const candidatas = filas.filter(
    (t) => t.evento === evento && t.origen.includes(actual),
  );
  if (candidatas.length === 0) return { permitido: false, motivo: 'estado' };

  const transicion = candidatas.find((t) => t.roles.includes(rol));
  return transicion
    ? { permitido: true, transicion }
    : { permitido: false, motivo: 'rol' };
}

/**
 * Transiciones que un usuario con `roles` puede ejecutar desde `actual` por
 * POST /polizas/estados (sin registrar, que ocurre al crear la póliza).
 */
export function accionesPermitidasPoliza(
  unidadEjecutora: number,
  actual: CodigoEstadoPoliza | null,
  roles: string[],
): TransicionPoliza[] {
  return (TRANSICIONES_POLIZA[unidadEjecutora] ?? []).filter(
    (t) =>
      EVENTOS_CAMBIO_ESTADO_POLIZA.includes(t.evento) &&
      t.origen.includes(actual) &&
      t.roles.some((rol) => roles.includes(rol)),
  );
}
