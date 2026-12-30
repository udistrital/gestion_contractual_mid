import { environment } from 'src/environments/environment';

/**
 * Máquina de estados del flujo de aprobación de minuta.
 *
 * COPIA de la tabla de gestion_contractual_mf/src/app/utils/maquina-estados.ts:
 * cualquier cambio en las filas se hace en los dos proyectos.
 * El MF la usa para mostrar acciones y decidir el estado destino; el MID, para
 * rechazar al registrar un estado que la tabla no permite y para registrar el cierre de
 * Rectoría cuando firman las dos partes (C17).
 *
 * Cada fila reproduce una fila de las matrices validadas de la documentación
 * (Rectoría, IDEXUD). En Rectoría la máquina termina en MINUTA_APROBADA, que el MID registra
 * sin actor cuando firman las dos partes (C17); en IDEXUD también, cuando firma el jefe de la
 * Oficina de Extensión (E18).
 * Los pasos sin actor (C17, E9, E18) los registra el MID en la misma solicitud de la firma.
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
  SUPERVISOR: 'SUPERVISOR',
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
  /** El jefe no da su visto bueno, pero el contrato continúa (Rectoría). */
  CONTINUAR_SIN_APROBACION: 'continuar-sin-aprobacion',
  /** Rectoría: la parte que toma el contrato para firmarlo lo bloquea para la otra (C9, C10, C15, C16). */
  TOMAR_PARA_FIRMA: 'tomar-para-firma',
  // IDEXUD (matriz v5): envíos a revisión del supervisor, del abogado y del jefe.
  ENVIAR_A_SUPERVISOR: 'enviar-a-supervisor',
  ENVIAR_A_ABOGADO: 'enviar-a-abogado',
  ENVIAR_A_FIRMA_JEFE: 'enviar-a-firma-jefe',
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
  /**
   * Condición sobre las firmas de la ronda (ver `firmasDeLaRonda`): `pendiente` si la otra
   * parte aún no firma (C15, C16), `completas` si ya firmaron las dos (C17) y
   * `sin_ordenador` si el ordenador aún no firma en la ronda actual (#456).
   */
  firmas?: 'pendiente' | 'completas' | 'sin_ordenador';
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
    roles: [ROLES.JEFE_RECTORIA, ROLES.ABOGADO_RECTORIA],
    destino: EI.RECHAZADO,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    // #456: jefe y abogado pueden rechazar en Rectoría antes de la firma del ordenador.
    origen: [
      EI.APROBADO_JEFE,
      EI.ENVIADO_SIN_APROBACION,
      EI.EN_REVISION_CONTRAPARTES,
      EI.EN_FIRMA_ORDENADOR,
      EI.EN_FIRMA_CONTRATISTA,
      EI.FIRMADO_CONTRATISTA,
    ],
    evento: EVENTOS.RECHAZAR,
    actividad: 'Rechazar contrato antes de la firma del ordenador',
    roles: [ROLES.JEFE_RECTORIA, ROLES.ABOGADO_RECTORIA],
    destino: EI.RECHAZADO,
    estadoGeneral: EG.POR_SUSCRIBIR,
    firmas: 'sin_ordenador',
  },
  {
    // C7: el contrato queda disponible para la firma de las dos partes.
    origen: [EI.APROBADO_JEFE],
    evento: EVENTOS.ENVIAR_A_ORDENADOR,
    actividad: 'Enviar Contrato a firma de Ordenador del Gasto y Contratista',
    roles: [ROLES.JEFE_RECTORIA],
    destino: EI.EN_REVISION_CONTRAPARTES,
    estadoGeneral: EG.SUSCRITO,
    pendiente: ['P9'],
  },
  {
    // C6: el jefe no da su visto bueno, pero el contrato continúa.
    // No es una aprobación: no pasa por APROBADO_JEFE.
    origen: [EI.EN_REVISION_JEFE],
    evento: EVENTOS.CONTINUAR_SIN_APROBACION,
    actividad: 'Continuar sin aprobación del Jefe Oficina',
    roles: [ROLES.JEFE_RECTORIA],
    destino: EI.ENVIADO_SIN_APROBACION,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    // C8: se encadena a C6 en el mismo clic, igual que C7 tras la aprobación.
    origen: [EI.ENVIADO_SIN_APROBACION],
    evento: EVENTOS.ENVIAR_A_ORDENADOR,
    actividad: 'Enviar Contrato a firma de Ordenador del Gasto y Contratista',
    roles: [ROLES.JEFE_RECTORIA],
    destino: EI.EN_REVISION_CONTRAPARTES,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    // C9: el ordenador toma el contrato antes que el contratista.
    origen: [EI.EN_REVISION_CONTRAPARTES],
    evento: EVENTOS.TOMAR_PARA_FIRMA,
    actividad: 'Tomar el contrato para firma',
    roles: [ROLES.ORDENADOR],
    destino: EI.EN_FIRMA_ORDENADOR,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    // C10: el contratista toma el contrato antes que el ordenador.
    origen: [EI.EN_REVISION_CONTRAPARTES],
    evento: EVENTOS.TOMAR_PARA_FIRMA,
    actividad: 'Tomar el contrato para firma',
    roles: [ROLES.PROVEEDOR],
    destino: EI.EN_FIRMA_CONTRATISTA,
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
    // C15: firmó primero el ordenador; el contratista toma el contrato para su firma.
    origen: [EI.FIRMADO_ORDENADOR],
    evento: EVENTOS.TOMAR_PARA_FIRMA,
    actividad: 'Tomar el contrato para firma (falta la firma del contratista)',
    roles: [ROLES.PROVEEDOR],
    destino: EI.EN_FIRMA_CONTRATISTA,
    estadoGeneral: EG.SUSCRITO,
    firmas: 'pendiente',
  },
  {
    // C16: firmó primero el contratista; el ordenador toma el contrato para su firma.
    origen: [EI.FIRMADO_CONTRATISTA],
    evento: EVENTOS.TOMAR_PARA_FIRMA,
    actividad: 'Tomar el contrato para firma (falta la firma del ordenador)',
    roles: [ROLES.ORDENADOR],
    destino: EI.EN_FIRMA_ORDENADOR,
    estadoGeneral: EG.SUSCRITO,
    firmas: 'pendiente',
  },
  {
    // C17: sin actor; el MID la registra en la misma solicitud de la segunda firma (C11 o C13).
    origen: [EI.FIRMADO_ORDENADOR, EI.FIRMADO_CONTRATISTA],
    evento: EVENTOS.AUTOMATICO,
    actividad: 'Ambas firmas completas',
    roles: [],
    destino: EI.MINUTA_APROBADA,
    estadoGeneral: EG.SUSCRITO,
    pendiente: ['P1'],
    firmas: 'completas',
  },
];

const TRANSICIONES_IDEXUD: TransicionEstado[] = [
  {
    origen: [null],
    evento: EVENTOS.REGISTRAR,
    actividad: 'Actualizar minuta en el sistema',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.BORRADOR,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    // E2 desde BORRADOR y E19 desde RECHAZADO (el abogado ajusta la minuta).
    origen: BORRADOR_O_RECHAZADO,
    evento: EVENTOS.ENVIAR_A_SUPERVISOR,
    actividad: 'Enviar a revisión',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.EN_REVISION_SUPERVISOR,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    // E3 desde BORRADOR y E20 desde RECHAZADO.
    origen: BORRADOR_O_RECHAZADO,
    evento: EVENTOS.DECLINAR,
    actividad: 'Declinar trámite',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.DECLINADO,
    estadoGeneral: EG.DECLINADO,
  },
  {
    // E20: el contratista también puede declinar el trámite rechazado.
    origen: [EI.RECHAZADO],
    evento: EVENTOS.DECLINAR,
    actividad: '¿Se Ajusta Minuta?',
    roles: [ROLES.PROVEEDOR],
    destino: EI.DECLINADO,
    estadoGeneral: EG.DECLINADO,
  },
  {
    origen: [EI.EN_REVISION_SUPERVISOR],
    evento: EVENTOS.APROBAR,
    actividad: '¿Aprueba Minuta?',
    roles: [ROLES.SUPERVISOR],
    destino: EI.APROBADO_SUPERVISOR,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    origen: [EI.EN_REVISION_SUPERVISOR],
    evento: EVENTOS.RECHAZAR,
    actividad: '¿Aprueba Minuta?',
    roles: [ROLES.SUPERVISOR],
    destino: EI.RECHAZADO,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    // E6: se encadena a E4 en el mismo clic («Aprobar y enviar para firmar»).
    origen: [EI.APROBADO_SUPERVISOR],
    evento: EVENTOS.ENVIAR_A_CONTRATISTA,
    actividad: 'Aprobar y enviar para firmar',
    roles: [ROLES.SUPERVISOR],
    destino: EI.EN_FIRMA_CONTRATISTA,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    // E7: con la firma del contratista pasa a SUSCRITO: el MID asigna el número.
    origen: [EI.EN_FIRMA_CONTRATISTA],
    evento: EVENTOS.FIRMAR,
    actividad: '¿Aprueba y Firma Minuta?',
    roles: [ROLES.PROVEEDOR],
    destino: EI.FIRMADO_CONTRATISTA,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.EN_FIRMA_CONTRATISTA],
    evento: EVENTOS.RECHAZAR,
    actividad: '¿Aprueba y Firma Minuta?',
    roles: [ROLES.PROVEEDOR],
    destino: EI.RECHAZADO,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    // E9: lo registra el MID en la misma solicitud de la firma del contratista (E7).
    origen: [EI.FIRMADO_CONTRATISTA],
    evento: EVENTOS.AUTOMATICO,
    actividad: 'Sin etiqueta en el diagrama',
    roles: [],
    destino: EI.EN_VALIDACION_FIRMA_SUPERVISOR,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.EN_VALIDACION_FIRMA_SUPERVISOR],
    evento: EVENTOS.APROBAR,
    actividad: '¿Firma válida y completa?',
    roles: [ROLES.SUPERVISOR],
    destino: EI.VALIDADA_SUPERVISOR,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    // E11: vuelve a POR SUSCRIBIR y conserva el número de contrato.
    origen: [EI.EN_VALIDACION_FIRMA_SUPERVISOR],
    evento: EVENTOS.RECHAZAR,
    actividad: '¿Firma válida y completa?',
    roles: [ROLES.SUPERVISOR],
    destino: EI.EN_FIRMA_CONTRATISTA,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    // E12: se encadena a E10 en el mismo clic (visto bueno y envío a revisión del abogado).
    origen: [EI.VALIDADA_SUPERVISOR],
    evento: EVENTOS.ENVIAR_A_ABOGADO,
    actividad:
      'Sin etiqueta en el diagrama (visto bueno y envío a revisión del abogado)',
    roles: [ROLES.SUPERVISOR],
    destino: EI.EN_REVISION_ABOGADO,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.EN_REVISION_ABOGADO],
    evento: EVENTOS.APROBAR,
    actividad: '¿Requiere Modificaciones?',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.APROBADO_ABOGADO,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    // E14: «¿Requiere Modificaciones?» = SI: vuelve a la validación de firma del supervisor.
    origen: [EI.EN_REVISION_ABOGADO],
    evento: EVENTOS.RECHAZAR,
    actividad: '¿Requiere Modificaciones?',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.EN_VALIDACION_FIRMA_SUPERVISOR,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    // E15: se encadena a E13 en el mismo clic (visto bueno y envío a revisión del jefe).
    origen: [EI.APROBADO_ABOGADO],
    evento: EVENTOS.ENVIAR_A_FIRMA_JEFE,
    actividad:
      'Sin etiqueta en el diagrama (visto bueno y envío a revisión del jefe)',
    roles: [ROLES.ABOGADO_IDEXUD],
    destino: EI.EN_REVISION_JEFE,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    origen: [EI.EN_REVISION_JEFE],
    evento: EVENTOS.FIRMAR,
    actividad: '¿Aprueba y Firma Minuta?',
    roles: [ROLES.JEFE_IDEXUD],
    destino: EI.FIRMADO_JEFE,
    estadoGeneral: EG.SUSCRITO,
  },
  {
    // E17: el rechazo del jefe vuelve a POR SUSCRIBIR (nueva versión vN+1) y conserva el número.
    origen: [EI.EN_REVISION_JEFE],
    evento: EVENTOS.RECHAZAR,
    actividad: '¿Aprueba y Firma Minuta?',
    roles: [ROLES.JEFE_IDEXUD],
    destino: EI.RECHAZADO,
    estadoGeneral: EG.POR_SUSCRIBIR,
  },
  {
    // E18: lo registra el MID en la misma solicitud de la firma del jefe (E16); el contratista
    // ya firmó en E7. Fin de la máquina.
    origen: [EI.FIRMADO_JEFE],
    evento: EVENTOS.AUTOMATICO,
    actividad: 'SÍ (Ambas firmas completas)',
    roles: [],
    destino: EI.MINUTA_APROBADA,
    estadoGeneral: EG.SUSCRITO,
  },
];

export const TRANSICIONES: { [unidadEjecutora: number]: TransicionEstado[] } = {
  [UE.RECTORIA]: TRANSICIONES_RECTORIA,
  [UE.IDEXUD]: TRANSICIONES_IDEXUD,
};

/** Id de un estado que no existe en Parámetros (0, hasta que exista el parámetro). */
const SIN_ID = 0;

/** Una fila que pasa por un estado sin id no se acepta hasta que exista el parámetro. */
function filaActiva(t: TransicionEstado): boolean {
  return t.destino !== SIN_ID && !t.origen.includes(SIN_ID);
}

/**
 * Firmas de la ronda actual según el historial de estados internos del contrato (del más
 * antiguo al más reciente, con el actual al final): cuentan desde la última entrada a
 * EN_REVISION_CONTRAPARTES (C15–C17) o, si es posterior, desde el último RECHAZADO: un
 * rechazo cierra la ronda aunque el historial no tenga EN_REVISION_CONTRAPARTES (contratos
 * que empezaron a firmarse con el flujo anterior). Sin ninguna de las dos, cuenta todo.
 */
export function firmasDeLaRonda(historial: number[]): {
  ordenador: boolean;
  contratista: boolean;
} {
  const inicio = Math.max(
    historial.lastIndexOf(EI.EN_REVISION_CONTRAPARTES),
    historial.lastIndexOf(EI.RECHAZADO),
  );
  const ronda = historial.slice(inicio + 1);
  return {
    ordenador: ronda.includes(EI.FIRMADO_ORDENADOR),
    contratista: ronda.includes(EI.FIRMADO_CONTRATISTA),
  };
}

/** La fila cumple su condición de firmas con el historial. */
function cumpleFirmas(t: TransicionEstado, historial: number[]): boolean {
  if (!t.firmas) return true;
  const { ordenador, contratista } = firmasDeLaRonda(historial);
  if (t.firmas === 'sin_ordenador') return !ordenador;
  return (t.firmas === 'completas') === (ordenador && contratista);
}

/**
 * Fila que registra el MID y no un cliente: el paso automático tras una firma. En Rectoría,
 * C17 (→ MINUTA_APROBADA, cuando la ronda tiene las dos firmas); en IDEXUD, E9 (→ validación
 * de firma del supervisor) y E18 (→ MINUTA_APROBADA). El MID la registra en la misma
 * solicitud de la firma; por eso `validarCambioEstado` la rechaza si llega de un cliente.
 */
export function registraElServidor(t: TransicionEstado): boolean {
  return t.evento === EVENTOS.AUTOMATICO;
}

function filasDelServidorDesde(
  unidadEjecutora: number,
  estado: number,
): TransicionEstado[] {
  return (TRANSICIONES[unidadEjecutora] ?? []).filter(
    (t) => filaActiva(t) && registraElServidor(t) && t.origen.includes(estado),
  );
}

/**
 * Indica si, tras registrar `estado` (una firma), el MID debe registrar un paso automático:
 * hay una fila del servidor activa desde ese estado.
 */
export function puedeCerrarseTrasFirma(
  unidadEjecutora: number,
  estado: number,
): boolean {
  return filasDelServidorDesde(unidadEjecutora, estado).length > 0;
}

/**
 * Paso automático que el MID registra tras la firma que dejó el contrato en `estado`, o
 * `null` si no aplica (en Rectoría, si falta una firma de la ronda). `historial` termina en
 * `estado`, del más antiguo al actual.
 */
export function cierreTrasFirma(
  unidadEjecutora: number,
  estado: number,
  historial: number[],
): TransicionEstado | null {
  return (
    filasDelServidorDesde(unidadEjecutora, estado).find((t) =>
      cumpleFirmas(t, historial),
    ) ?? null
  );
}

/**
 * Indica si validar un cambio desde `actual` requiere el historial de estados: alguna
 * fila activa desde ese estado depende de las firmas de la ronda.
 */
export function requiereHistorial(
  unidadEjecutora: number,
  actual: number | null,
): boolean {
  return (TRANSICIONES[unidadEjecutora] ?? []).some(
    (t) => filaActiva(t) && t.firmas && t.origen.includes(actual),
  );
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
 *   Las filas sin actor (paso automático) aceptan el rol de quien encadena el paso,
 *   salvo las que registra el MID (`registraElServidor`: C17, E9, E18): ningún cliente las
 *   registra.
 *
 * `historial` son los estados internos del contrato, del más antiguo al actual; decide
 * las filas que dependen de las firmas de la ronda (C15–C17). Sin él se toma solo el
 * estado actual.
 */
export function validarCambioEstado(
  unidadEjecutora: number,
  actual: number | null,
  destino: number,
  estadoGeneral: number,
  rol: string,
  historial?: number[],
): ValidacionCambioEstado {
  const filas = TRANSICIONES[unidadEjecutora] ?? [];
  if (filas.length === 0) return { permitido: false, motivo: 'unidad' };

  const estados = historial ?? (actual === null ? [] : [actual]);
  const candidatas = filas.filter(
    (t) =>
      filaActiva(t) &&
      t.origen.includes(actual) &&
      t.destino === destino &&
      t.estadoGeneral === estadoGeneral &&
      cumpleFirmas(t, estados),
  );
  if (candidatas.length === 0) return { permitido: false, motivo: 'estado' };

  const transicion = candidatas.find(
    (t) =>
      !registraElServidor(t) &&
      (t.roles.length === 0 || t.roles.includes(rol)),
  );
  return transicion
    ? { permitido: true, transicion }
    : { permitido: false, motivo: 'rol' };
}
