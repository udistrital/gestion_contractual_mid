import { environment } from 'src/environments/environment';

/**
 * Máquina de estados del flujo de aprobación de minuta.
 *
 * COPIA de la tabla de gestion_contractual_mf/src/app/utils/maquina-estados.ts:
 * cualquier cambio en las filas se hace en los dos proyectos.
 * El MF la usa para mostrar acciones y decidir el estado destino; el MID, para
 * rechazar al registrar un estado que la tabla no permite (#428).
 *
 * Cada fila reproduce una fila de las matrices validadas de la documentación
 * (Rectoría, IDEXUD). La máquina termina en FIRMAS_COMPLETAS, que se registra cuando
 * el abogado (a) revisa el contrato firmado por las partes y no requiere modificación.
 * El tramo posterior (registro de la póliza y acta de aprobación) no se incluye.
 * Una transición que no figura en la tabla no está permitida.
 */

const {
  ESTADOS_INTERNOS: EI,
  ESTADOS_GENERALES: EG,
  UNIDADES_EJECUTORAS: UE,
} = environment;

export const ROLES = {
  ABOGADO_RECTORIA: 'ABOGADO_CONTRATACION_RECTOR',
  JEFE_RECTORIA: 'JEFE_CONTRATACION_RECTOR',
  ABOGADO_IDEXUD: 'ABOGADO_CONTRATACION_IDEXUD',
  JEFE_IDEXUD: 'JEFE_CONTRATACION_IDEXUD',
  ORDENADOR: 'ORDENADOR_DEL_GASTO',
  PROVEEDOR: 'PROVEEDOR',
} as const;

export const EVENTOS = {
  REGISTRAR: 'registrar',
  ENVIAR_A_JEFE: 'enviar-a-jefe',
  DECLINAR: 'declinar',
  APROBAR: 'aprobar',
  RECHAZAR: 'rechazar',
  ENVIAR_A_ORDENADOR: 'enviar-a-ordenador',
  REVISAR: 'revisar',
  FIRMAR: 'firmar',
  ENVIAR_A_CONTRATISTA: 'enviar-a-contratista',
  /** «Sí» del abogado (a) a «¿Requiere alguna modificación?» sobre el contrato firmado. */
  SOLICITAR_AJUSTE: 'solicitar-ajuste',
  /** El jefe no da su visto bueno, pero el contrato continúa (Rectoría, #437). */
  CONTINUAR_SIN_APROBACION: 'continuar-sin-aprobacion',
  /** Paso sin actividad ni actor en el diagrama. */
  AUTOMATICO: 'automatico',
} as const;

export type Evento = (typeof EVENTOS)[keyof typeof EVENTOS];

export interface TransicionEstado {
  /** Estados internos de origen; `null` cuando la transición crea el contrato. */
  origen: Array<number | null>;
  evento: Evento;
  /** Actividad del diagrama BPMN tal como aparece en la matriz. */
  actividad: string;
  /** Roles autorizados. Vacío cuando no hay actor (evento automático). */
  roles: string[];
  destino: number;
  /** Estado general resultante. */
  estadoGeneral: number;
  /** Decisiones pendientes de la documentación que afectan a esta fila. */
  pendiente?: string[];
}

const BORRADOR_O_RECHAZADO = [EI.BORRADOR, EI.RECHAZADO];

const TRANSICIONES_RECTORIA: TransicionEstado[] = [
  {
    origen: [null],
    evento: EVENTOS.REGISTRAR,
    actividad: 'Registrar Contrato por Abogado (a)',
    roles: [ROLES.ABOGADO_RECTORIA],
    destino: EI.BORRADOR,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: BORRADOR_O_RECHAZADO,
    evento: EVENTOS.ENVIAR_A_JEFE,
    actividad: 'Contrato Registrado, Enviar Aprobación Jefe Oficina',
    roles: [ROLES.ABOGADO_RECTORIA],
    destino: EI.EN_REVISION_JEFE,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: BORRADOR_O_RECHAZADO,
    evento: EVENTOS.DECLINAR,
    actividad: 'Declinar Contrato',
    roles: [ROLES.ABOGADO_RECTORIA],
    destino: EI.DECLINADO,
    estadoGeneral: EG.DECLINADO,
  },
  {
    origen: [EI.EN_REVISION_JEFE],
    evento: EVENTOS.APROBAR,
    actividad: 'Revisar y Aprobar Contrato y documentos',
    roles: [ROLES.JEFE_RECTORIA],
    destino: EI.APROBADO_JEFE,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: [EI.EN_REVISION_JEFE],
    evento: EVENTOS.RECHAZAR,
    actividad: 'Revisar y Aprobar Contrato y documentos',
    roles: [ROLES.JEFE_RECTORIA],
    destino: EI.RECHAZADO,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: [EI.APROBADO_JEFE],
    evento: EVENTOS.ENVIAR_A_ORDENADOR,
    actividad: 'Enviar Contrato a Ordenador del Gasto',
    roles: [ROLES.JEFE_RECTORIA],
    destino: EI.EN_FIRMA_ORDENADOR,
    estadoGeneral: EG.SUSCRITO,
    pendiente: ['P9'],
  },
  {
    // C15 (#437): el jefe no da su visto bueno, pero el contrato continúa.
    // No es una aprobación: no pasa por APROBADO_JEFE.
    origen: [EI.EN_REVISION_JEFE],
    evento: EVENTOS.CONTINUAR_SIN_APROBACION,
    actividad: 'Continuar sin aprobación del Jefe Oficina',
    roles: [ROLES.JEFE_RECTORIA],
    destino: EI.SIN_APROBACION_JEFE,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    // C16 (#437): se encadena a C15 en el mismo clic, igual que C6 tras la aprobación.
    origen: [EI.SIN_APROBACION_JEFE],
    evento: EVENTOS.ENVIAR_A_ORDENADOR,
    actividad: 'Enviar Contrato a Ordenador del Gasto',
    roles: [ROLES.JEFE_RECTORIA],
    destino: EI.EN_FIRMA_ORDENADOR,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.EN_FIRMA_ORDENADOR],
    evento: EVENTOS.FIRMAR,
    actividad: 'Revisar Contrato · Firmar Contrato por Ordenador del Gasto',
    roles: [ROLES.ORDENADOR],
    destino: EI.FIRMADO_ORDENADOR,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.EN_FIRMA_ORDENADOR],
    evento: EVENTOS.RECHAZAR,
    actividad: 'Revisar Contrato',
    roles: [ROLES.ORDENADOR],
    destino: EI.RECHAZADO,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: [EI.FIRMADO_ORDENADOR],
    evento: EVENTOS.ENVIAR_A_CONTRATISTA,
    actividad: 'Enviar a Contratista',
    roles: [ROLES.ORDENADOR],
    destino: EI.EN_FIRMA_CONTRATISTA,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.EN_FIRMA_CONTRATISTA],
    evento: EVENTOS.FIRMAR,
    actividad: 'Revisar Contrato · Firmar Contrato y adjuntar póliza',
    roles: [ROLES.PROVEEDOR],
    destino: EI.FIRMADO_CONTRATISTA,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.EN_FIRMA_CONTRATISTA],
    evento: EVENTOS.RECHAZAR,
    actividad: 'Revisar Contrato',
    roles: [ROLES.PROVEEDOR],
    destino: EI.RECHAZADO,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: [EI.FIRMADO_CONTRATISTA],
    evento: EVENTOS.SOLICITAR_AJUSTE,
    actividad: 'Revisar Contrato Firmado por las partes y póliza',
    roles: [ROLES.ABOGADO_RECTORIA],
    destino: EI.AJUSTE_CONTRATISTA,
    estadoGeneral: EG.SUSCRITO,
    pendiente: ['P12'],
  },
  {
    origen: [EI.FIRMADO_CONTRATISTA],
    evento: EVENTOS.APROBAR,
    actividad: 'Revisar Contrato Firmado por las partes y póliza',
    roles: [ROLES.ABOGADO_RECTORIA],
    destino: EI.FIRMAS_COMPLETAS,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    // Actor por definir en la matriz: se restringe al abogado (a) que solicitó el ajuste.
    origen: [EI.AJUSTE_CONTRATISTA],
    evento: EVENTOS.ENVIAR_A_CONTRATISTA,
    actividad: 'Sin actividad definida en el diagrama',
    roles: [ROLES.ABOGADO_RECTORIA],
    destino: EI.EN_FIRMA_CONTRATISTA,
    estadoGeneral: EG.SUSCRITO,
    pendiente: ['P12'],
  },
];

const TRANSICIONES_IDEXUD: TransicionEstado[] = [
  {
    origen: [null],
    evento: EVENTOS.REGISTRAR,
    actividad: 'Registrar Contrato por Abogado (a)',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.BORRADOR,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: BORRADOR_O_RECHAZADO,
    evento: EVENTOS.ENVIAR_A_JEFE,
    actividad: 'Contrato Registrado, Enviar Aprobación Jefe Oficina',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.EN_REVISION_JEFE,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: BORRADOR_O_RECHAZADO,
    evento: EVENTOS.DECLINAR,
    actividad: 'Declinar Contrato',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.DECLINADO,
    estadoGeneral: EG.DECLINADO,
  },
  {
    origen: [EI.EN_REVISION_JEFE],
    evento: EVENTOS.APROBAR,
    actividad: 'Revisar y Aprobar Contrato y documentos',
    roles: [ROLES.JEFE_IDEXUD],
    destino: EI.APROBADO_JEFE,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: [EI.EN_REVISION_JEFE],
    evento: EVENTOS.RECHAZAR,
    actividad: 'Revisar y Aprobar Contrato y documentos',
    roles: [ROLES.JEFE_IDEXUD],
    destino: EI.RECHAZADO,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: [EI.APROBADO_JEFE],
    evento: EVENTOS.ENVIAR_A_ORDENADOR,
    actividad: 'Enviar Contrato a Ordenador del Gasto',
    roles: [ROLES.JEFE_IDEXUD],
    destino: EI.EN_REVISION_ORDENADOR,
    estadoGeneral: EG.SUSCRITO,
    pendiente: ['P9'],
  },
  {
    // REVISADO_ORDENADOR (6822) es APROBADO_ORDENADOR en la matriz y los diagramas.
    origen: [EI.EN_REVISION_ORDENADOR],
    evento: EVENTOS.REVISAR,
    actividad: 'Revisar Contrato',
    roles: [ROLES.ORDENADOR],
    destino: EI.REVISADO_ORDENADOR,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.EN_REVISION_ORDENADOR],
    evento: EVENTOS.RECHAZAR,
    actividad: 'Revisar Contrato',
    roles: [ROLES.ORDENADOR],
    destino: EI.RECHAZADO,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: [EI.REVISADO_ORDENADOR],
    evento: EVENTOS.ENVIAR_A_CONTRATISTA,
    actividad: 'Enviar a Contratista',
    roles: [ROLES.ORDENADOR],
    destino: EI.EN_FIRMA_CONTRATISTA,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.EN_FIRMA_CONTRATISTA],
    evento: EVENTOS.FIRMAR,
    actividad: 'Revisar Contrato · Firmar Contrato y adjuntar póliza',
    roles: [ROLES.PROVEEDOR],
    destino: EI.FIRMADO_CONTRATISTA,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.EN_FIRMA_CONTRATISTA],
    evento: EVENTOS.RECHAZAR,
    actividad: 'Revisar Contrato',
    roles: [ROLES.PROVEEDOR],
    destino: EI.RECHAZADO,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: [EI.FIRMADO_CONTRATISTA],
    evento: EVENTOS.AUTOMATICO,
    actividad: 'Sin actividad intermedia en el diagrama',
    roles: [],
    destino: EI.EN_FIRMA_ORDENADOR,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    // Sin compuerta en el diagrama: no hay transición de rechazo desde EN_FIRMA_ORDENADOR.
    origen: [EI.EN_FIRMA_ORDENADOR],
    evento: EVENTOS.FIRMAR,
    actividad: 'Firmar y Enviar a Abogado (a)',
    roles: [ROLES.ORDENADOR],
    destino: EI.FIRMADO_ORDENADOR,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.FIRMADO_ORDENADOR],
    evento: EVENTOS.SOLICITAR_AJUSTE,
    actividad: 'Revisar Contrato Firmado por las partes y póliza',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.AJUSTE_CONTRATISTA,
    estadoGeneral: EG.SUSCRITO,
    pendiente: ['P12'],
  },
  {
    origen: [EI.FIRMADO_ORDENADOR],
    evento: EVENTOS.APROBAR,
    actividad: 'Revisar Contrato Firmado por las partes y póliza',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.FIRMAS_COMPLETAS,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    // Actor por definir en la matriz: se restringe al abogado (a) que solicitó el ajuste.
    // Al volver a EN_FIRMA_CONTRATISTA, el ordenador del gasto firma de nuevo.
    origen: [EI.AJUSTE_CONTRATISTA],
    evento: EVENTOS.ENVIAR_A_CONTRATISTA,
    actividad: 'Sin actividad definida en el diagrama',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.EN_FIRMA_CONTRATISTA,
    estadoGeneral: EG.SUSCRITO,
    pendiente: ['P12'],
  },
];

export const TRANSICIONES: { [unidadEjecutora: number]: TransicionEstado[] } = {
  [UE.RECTORIA]: TRANSICIONES_RECTORIA,
  [UE.IDEXUD]: TRANSICIONES_IDEXUD,
};

/** Id de un estado que Parámetros aún no ha creado (p. ej. AJUSTE_CONTRATISTA en 0). */
const SIN_ID = 0;

/** Una fila que pasa por un estado sin id no se acepta hasta que exista el parámetro. */
function filaActiva(t: TransicionEstado): boolean {
  return t.destino !== SIN_ID && !t.origen.includes(SIN_ID);
}

/** Resultado de validar un cambio de estado contra la tabla. */
export type ValidacionCambioEstado =
  | { permitido: true; transicion: TransicionEstado }
  | { permitido: false; motivo: 'unidad' | 'estado' | 'rol' };

/**
 * Valida un cambio de estado tal como lo envía el MF (estado interno destino, estado
 * general y rol) desde el estado interno actual del contrato (`null` si aún no tiene).
 *
 * - `unidad`: la unidad ejecutora no tiene flujo definido.
 * - `estado`: desde el estado actual no hay una fila hacia ese destino y estado general
 *   (transición no permitida, o el contrato cambió de estado antes de esta solicitud).
 * - `rol`: la transición existe, pero el rol no está autorizado para registrarla.
 *   Las filas sin actor (paso automático) aceptan el rol de quien encadena el paso.
 */
export function validarCambioEstado(
  unidadEjecutora: number,
  actual: number | null,
  destino: number,
  estadoGeneral: number,
  rol: string,
): ValidacionCambioEstado {
  const filas = TRANSICIONES[unidadEjecutora] ?? [];
  if (filas.length === 0) return { permitido: false, motivo: 'unidad' };

  const candidatas = filas.filter(
    (t) =>
      filaActiva(t) &&
      t.origen.includes(actual) &&
      t.destino === destino &&
      t.estadoGeneral === estadoGeneral,
  );
  if (candidatas.length === 0) return { permitido: false, motivo: 'estado' };

  const transicion = candidatas.find(
    (t) => t.roles.length === 0 || t.roles.includes(rol),
  );
  return transicion
    ? { permitido: true, transicion }
    : { permitido: false, motivo: 'rol' };
}
