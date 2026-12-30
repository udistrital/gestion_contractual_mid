import { environment } from 'src/environments/environment';
import { EVENTOS, ROLES } from '../contrato-general/maquina-estados';

const { UNIDADES_EJECUTORAS: UE } = environment;

export const CODIGOS_ESTADO_POLIZA = [
  'POR_REGISTRAR_ACTA',
  'ACTA_REGISTRADA',
  'EN_REVISION_JEFE',
  'ACTA_APROBADA_JEFE',
  'EN_REVISION_SUPERVISOR',
  'ACTA_APROBADA_SUPERVISOR',
  'RECHAZADA',
] as const;

export type CodigoEstadoPoliza = (typeof CODIGOS_ESTADO_POLIZA)[number];

export const EVENTOS_POLIZA = {
  REGISTRAR: EVENTOS.REGISTRAR,
  REGISTRAR_ACTA: 'registrar-acta',
  ENVIAR_A_JEFE: EVENTOS.ENVIAR_A_JEFE,
  APROBAR: EVENTOS.APROBAR,
  RECHAZAR: EVENTOS.RECHAZAR,
} as const;

export type EventoPoliza = (typeof EVENTOS_POLIZA)[keyof typeof EVENTOS_POLIZA];

export const EVENTOS_CAMBIO_ESTADO_POLIZA: ReadonlyArray<EventoPoliza> = [
  EVENTOS_POLIZA.REGISTRAR_ACTA,
  EVENTOS_POLIZA.ENVIAR_A_JEFE,
  EVENTOS_POLIZA.APROBAR,
  EVENTOS_POLIZA.RECHAZAR,
];

export type ActorPoliza = 'abogado' | 'jefe' | 'supervisor';

export type ManejoActa =
  /** Registra el acta recibida y desactiva las anteriores. */
  | 'reemplazar'
  /** Exige que la póliza tenga un acta activa. */
  | 'exigir-activa';

export interface TransicionPoliza {
  /** Estados de origen; `null` cuando la transición crea el primer estado de la póliza. */
  origen: Array<CodigoEstadoPoliza | null>;
  evento: EventoPoliza;
  actividad: string;
  actor: ActorPoliza;
  destino: CodigoEstadoPoliza;
  /** Estado que se registra enseguida, sin otra acción. */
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
    destino: 'ACTA_REGISTRADA',
    acta: 'reemplazar',
  },
  {
    origen: ['ACTA_REGISTRADA'],
    evento: EVENTOS_POLIZA.ENVIAR_A_JEFE,
    actividad: 'Enviar acta a revisión del jefe',
    actor: 'abogado',
    destino: 'EN_REVISION_JEFE',
    acta: 'exigir-activa',
  },
  {
    origen: ['RECHAZADA'],
    evento: EVENTOS_POLIZA.ENVIAR_A_JEFE,
    actividad: 'Cargar acta corregida y enviar al jefe',
    actor: 'abogado',
    destino: 'EN_REVISION_JEFE',
    acta: 'reemplazar',
  },
  {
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

const ROLES_POR_ACTOR: {
  [unidadEjecutora: number]: Record<Exclude<ActorPoliza, 'supervisor'>, string>;
} = {
  [UE.RECTORIA]: { abogado: ROLES.ABOGADO_RECTORIA, jefe: ROLES.JEFE_RECTORIA },
};

export const ROLES_REGISTRO_POLIZA: { [unidadEjecutora: number]: string[] } = {
  [UE.RECTORIA]: [ROLES.ABOGADO_RECTORIA],
  [UE.IDEXUD]: [ROLES.ABOGADO_IDEXUD],
};

export const ESTADOS_POLIZA_EDITABLES: ReadonlyArray<CodigoEstadoPoliza> = [
  'POR_REGISTRAR_ACTA',
  'ACTA_REGISTRADA',
  'RECHAZADA',
];

export const ESTADOS_AMPAROS_EDITABLES: ReadonlyArray<CodigoEstadoPoliza> = [
  'POR_REGISTRAR_ACTA',
  'RECHAZADA',
];

export function tieneFlujoPoliza(unidadEjecutora: number): boolean {
  return (TRANSICIONES_POLIZA[unidadEjecutora] ?? []).length > 0;
}

/** `null` si el rol del actor no está configurado. */
export function rolDelActor(
  unidadEjecutora: number,
  actor: ActorPoliza,
  rolSupervisor: string | null,
): string | null {
  if (actor === 'supervisor') return rolSupervisor;
  return ROLES_POR_ACTOR[unidadEjecutora]?.[actor] ?? null;
}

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

// Orden: unidad → estado → rol. Si el rol tiene el evento desde otro estado, informa `estado`.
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

  const enOtroEstado = TRANSICIONES_POLIZA[unidadEjecutora].some(
    (t) =>
      t.evento === evento &&
      rolDelActor(unidadEjecutora, t.actor, rolSupervisor) === rol,
  );
  return { permitido: false, motivo: enOtroEstado ? 'estado' : 'rol' };
}

export function esRolFijo(unidadEjecutora: number, rol: string): boolean {
  return Object.values(ROLES_POR_ACTOR[unidadEjecutora] ?? {}).includes(rol);
}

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
