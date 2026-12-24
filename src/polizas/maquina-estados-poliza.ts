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
 * Ajustada con las observaciones del analista en el comentario 7933416103: estado inicial
 * POR_REGISTRAR_ACTA, estados de aprobación por actor y RECHAZADA (antes DEVUELTA), que
 * vuelve al abogado. Solo Rectoría. El regreso del contrato al contratista no se incluye.
 *
 * Con la observación del líder técnico (comentario 8039468603): RECHAZADA no vuelve a
 * REGISTRADA; se mantiene hasta que el abogado carga el acta corregida y firmada y la envía
 * de nuevo a EN_REVISION_JEFE.
 *
 * Las filas usan códigos y actores, no ids ni nombres de rol fijos: los estados aún no
 * existen en Parámetros y el rol del supervisor no está definido; ambos se leen de la
 * configuración de cada ambiente (ver `configuracion-estados-poliza.ts`).
 */

const { UNIDADES_EJECUTORAS: UE } = environment;

export const CODIGOS_ESTADO_POLIZA = [
  'POR_REGISTRAR_ACTA',
  'REGISTRADA',
  'EN_REVISION_JEFE',
  'ACTA_APROBADA_JEFE',
  'EN_REVISION_SUPERVISOR',
  'ACTA_APROBADA_SUPERVISOR',
  'RECHAZADA',
] as const;

export type CodigoEstadoPoliza = (typeof CODIGOS_ESTADO_POLIZA)[number];

export const EVENTOS_POLIZA = {
  /** Ocurre solo al crear la póliza (POST /polizas). */
  REGISTRAR: EVENTOS.REGISTRAR,
  REGISTRAR_ACTA: 'registrar-acta',
  ENVIAR_A_JEFE: EVENTOS.ENVIAR_A_JEFE,
  APROBAR: EVENTOS.APROBAR,
  RECHAZAR: EVENTOS.RECHAZAR,
} as const;

export type EventoPoliza = (typeof EVENTOS_POLIZA)[keyof typeof EVENTOS_POLIZA];

/** Eventos que acepta POST /polizas/estados. */
export const EVENTOS_CAMBIO_ESTADO_POLIZA: ReadonlyArray<EventoPoliza> = [
  EVENTOS_POLIZA.REGISTRAR_ACTA,
  EVENTOS_POLIZA.ENVIAR_A_JEFE,
  EVENTOS_POLIZA.APROBAR,
  EVENTOS_POLIZA.RECHAZAR,
];

/**
 * Quién ejecuta la transición. Abogado y jefe se validan por rol y unidad ejecutora; el
 * supervisor, por su rol (configurable) y por ser el supervisor principal del contrato.
 */
export type ActorPoliza = 'abogado' | 'jefe' | 'supervisor';

/** Qué hace la transición con el acta en documento_contrato. */
export type ManejoActa =
  /** Registra el acta recibida y desactiva las anteriores. */
  | 'reemplazar'
  /** Exige que la póliza tenga un acta activa. */
  | 'exigir-activa';

export interface TransicionPoliza {
  /** Estados de origen; `null` cuando la transición crea el primer estado de la póliza. */
  origen: Array<CodigoEstadoPoliza | null>;
  evento: EventoPoliza;
  /** Actividad del diagrama BPMN (#411). */
  actividad: string;
  actor: ActorPoliza;
  destino: CodigoEstadoPoliza;
  /**
   * Estado que el MID registra enseguida, sin otra acción (ACTA_APROBADA_JEFE →
   * EN_REVISION_SUPERVISOR).
   */
  siguiente?: CodigoEstadoPoliza;
  requiereMotivo?: boolean;
  acta?: ManejoActa;
}

const TRANSICIONES_POLIZA_RECTORIA: TransicionPoliza[] = [
  {
    origen: [null],
    evento: EVENTOS_POLIZA.REGISTRAR,
    actividad: 'Registrar póliza',
    actor: 'abogado',
    destino: 'POR_REGISTRAR_ACTA',
  },
  {
    origen: ['POR_REGISTRAR_ACTA'],
    evento: EVENTOS_POLIZA.REGISTRAR_ACTA,
    actividad: 'Cargar acta de aprobación firmada por el abogado',
    actor: 'abogado',
    destino: 'REGISTRADA',
    acta: 'reemplazar',
  },
  {
    origen: ['REGISTRADA'],
    evento: EVENTOS_POLIZA.ENVIAR_A_JEFE,
    actividad: 'Enviar acta a revisión del jefe',
    actor: 'abogado',
    destino: 'EN_REVISION_JEFE',
    acta: 'exigir-activa',
  },
  {
    // La póliza rechazada se mantiene en RECHAZADA hasta este envío, que exige el acta
    // corregida y firmada: la registra, pasa a EN_REVISION_JEFE y desactiva la anterior.
    origen: ['RECHAZADA'],
    evento: EVENTOS_POLIZA.ENVIAR_A_JEFE,
    actividad: 'Cargar acta corregida y enviar al jefe',
    actor: 'abogado',
    destino: 'EN_REVISION_JEFE',
    acta: 'reemplazar',
  },
  {
    // Desde ACTA_APROBADA_JEFE, el mismo evento completa el paso a EN_REVISION_SUPERVISOR
    // que no se pudo registrar, sin volver a escribir el acta ni ACTA_APROBADA_JEFE.
    origen: ['EN_REVISION_JEFE', 'ACTA_APROBADA_JEFE'],
    evento: EVENTOS_POLIZA.APROBAR,
    actividad: 'Aprobar y cargar acta firmada por el abogado y el jefe',
    actor: 'jefe',
    destino: 'ACTA_APROBADA_JEFE',
    siguiente: 'EN_REVISION_SUPERVISOR',
    acta: 'reemplazar',
  },
  {
    origen: ['EN_REVISION_SUPERVISOR'],
    evento: EVENTOS_POLIZA.APROBAR,
    actividad: 'Revisar y aprobar acta',
    actor: 'supervisor',
    destino: 'ACTA_APROBADA_SUPERVISOR',
  },
  {
    origen: ['EN_REVISION_JEFE'],
    evento: EVENTOS_POLIZA.RECHAZAR,
    actividad: 'Rechazar acta con observaciones',
    actor: 'jefe',
    destino: 'RECHAZADA',
    requiereMotivo: true,
  },
  {
    origen: ['EN_REVISION_SUPERVISOR'],
    evento: EVENTOS_POLIZA.RECHAZAR,
    actividad: 'Rechazar acta con observaciones',
    actor: 'supervisor',
    destino: 'RECHAZADA',
    requiereMotivo: true,
  },
];

export const TRANSICIONES_POLIZA: {
  [unidadEjecutora: number]: TransicionPoliza[];
} = {
  [UE.RECTORIA]: TRANSICIONES_POLIZA_RECTORIA,
};

/** Roles fijos de abogado y jefe por unidad (el del supervisor es configurable). */
const ROLES_POR_ACTOR: {
  [unidadEjecutora: number]: Record<Exclude<ActorPoliza, 'supervisor'>, string>;
} = {
  [UE.RECTORIA]: { abogado: ROLES.ABOGADO_RECTORIA, jefe: ROLES.JEFE_RECTORIA },
};

/**
 * Roles que registran y editan pólizas (POST y PUT /polizas) por unidad. IDEXUD no tiene
 * el flujo del acta, pero conserva el registro y la edición de sus pólizas.
 */
export const ROLES_REGISTRO_POLIZA: { [unidadEjecutora: number]: string[] } = {
  [UE.RECTORIA]: [ROLES.ABOGADO_RECTORIA],
  [UE.IDEXUD]: [ROLES.ABOGADO_IDEXUD],
};

/** Estados en los que la póliza se puede editar (PUT /polizas/{id}). */
export const ESTADOS_POLIZA_EDITABLES: ReadonlyArray<CodigoEstadoPoliza> = [
  'POR_REGISTRAR_ACTA',
  'REGISTRADA',
  'RECHAZADA',
];

/**
 * Estados en los que se crean, modifican o desactivan los amparos de la póliza. En
 * REGISTRADA no: el acta cargada ya tiene los amparos (para cambiarlos se edita la póliza,
 * que vuelve a POR_REGISTRAR_ACTA).
 */
export const ESTADOS_AMPAROS_EDITABLES: ReadonlyArray<CodigoEstadoPoliza> = [
  'POR_REGISTRAR_ACTA',
  'RECHAZADA',
];

/** Indica si la unidad ejecutora tiene el flujo del acta de póliza. */
export function tieneFlujoPoliza(unidadEjecutora: number): boolean {
  return (TRANSICIONES_POLIZA[unidadEjecutora] ?? []).length > 0;
}

/**
 * Rol que corresponde al actor en la unidad; `null` si no está definido (el supervisor sin
 * `rolSupervisor` configurado).
 */
export function rolDelActor(
  unidadEjecutora: number,
  actor: ActorPoliza,
  rolSupervisor: string | null,
): string | null {
  if (actor === 'supervisor') return rolSupervisor;
  return ROLES_POR_ACTOR[unidadEjecutora]?.[actor] ?? null;
}

/** Transiciones con ese evento desde el estado actual (las de cualquier actor). */
export function transicionesDesde(
  unidadEjecutora: number,
  actual: CodigoEstadoPoliza | null,
  evento: string,
): TransicionPoliza[] {
  return (TRANSICIONES_POLIZA[unidadEjecutora] ?? []).filter(
    (t) => t.evento === evento && t.origen.includes(actual),
  );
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
 * - `rol`: la fila existe, pero el rol no corresponde a su actor. Si el rol tiene ese evento
 *   desde otro estado, se informa `estado` (acción repetida o fuera de turno).
 */
export function validarEventoPoliza(
  unidadEjecutora: number,
  actual: CodigoEstadoPoliza | null,
  evento: string,
  rol: string,
  rolSupervisor: string | null = null,
): ValidacionEventoPoliza {
  if (!tieneFlujoPoliza(unidadEjecutora)) {
    return { permitido: false, motivo: 'unidad' };
  }
  const candidatas = transicionesDesde(unidadEjecutora, actual, evento);
  if (candidatas.length === 0) return { permitido: false, motivo: 'estado' };

  const transicion = candidatas.find(
    (t) => rolDelActor(unidadEjecutora, t.actor, rolSupervisor) === rol,
  );
  if (transicion) return { permitido: true, transicion };

  // El rol tiene ese evento desde otro estado: es una acción repetida o fuera de turno
  // (p. ej. el jefe que repite aprobar cuando la póliza ya está con el supervisor).
  const enOtroEstado = TRANSICIONES_POLIZA[unidadEjecutora].some(
    (t) =>
      t.evento === evento &&
      rolDelActor(unidadEjecutora, t.actor, rolSupervisor) === rol,
  );
  return { permitido: false, motivo: enOtroEstado ? 'estado' : 'rol' };
}

/** Indica si el rol es el de abogado o jefe de la unidad (no necesita el del supervisor). */
export function esRolFijo(unidadEjecutora: number, rol: string): boolean {
  return Object.values(ROLES_POR_ACTOR[unidadEjecutora] ?? {}).includes(rol);
}

/**
 * Transiciones que un usuario con `roles` puede ejecutar desde `actual` por
 * POST /polizas/estados (sin registrar, que ocurre al crear la póliza), limitadas a los
 * actores que el servicio ya verificó para ese usuario.
 */
export function accionesPermitidasPoliza(
  unidadEjecutora: number,
  actual: CodigoEstadoPoliza | null,
  roles: string[],
  actores: ReadonlyArray<ActorPoliza>,
  rolSupervisor: string | null = null,
): TransicionPoliza[] {
  return (TRANSICIONES_POLIZA[unidadEjecutora] ?? []).filter((t) => {
    const rol = rolDelActor(unidadEjecutora, t.actor, rolSupervisor);
    return (
      EVENTOS_CAMBIO_ESTADO_POLIZA.includes(t.evento) &&
      t.origen.includes(actual) &&
      actores.includes(t.actor) &&
      rol !== null &&
      roles.includes(rol)
    );
  });
}
