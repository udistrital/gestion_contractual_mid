/**
 * Variables del flujo de pólizas (#447) para las pruebas. Los ids son ficticios: los estados
 * de la póliza y el tipo del acta aún no existen en Parámetros, y el rol del supervisor no
 * está definido.
 */
export const ESTADOS_POLIZA_PRUEBA = {
  POR_REGISTRAR_ACTA: 90000,
  REGISTRADA: 90001,
  EN_REVISION_JEFE: 90002,
  ACTA_APROBADA_JEFE: 90003,
  EN_REVISION_SUPERVISOR: 90004,
  ACTA_APROBADA_SUPERVISOR: 90005,
  RECHAZADA: 90006,
} as const;

export const TIPO_ACTA_PRUEBA = 90010;
export const ROL_SUPERVISOR_PRUEBA = 'SUPERVISOR_POLIZA_PRUEBA';

export const ENTORNO_POLIZAS_PRUEBA: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(ESTADOS_POLIZA_PRUEBA).map(([codigo, id]) => [
      `POLIZA_ESTADO_${codigo}_ID`,
      String(id),
    ]),
  ),
  POLIZA_TIPO_DOCUMENTO_ACTA_ID: String(TIPO_ACTA_PRUEBA),
  POLIZA_ROL_SUPERVISOR: ROL_SUPERVISOR_PRUEBA,
};

/** Variables de prueba sin las indicadas. */
export const entornoSin = (...variables: string[]): Record<string, string> =>
  Object.fromEntries(
    Object.entries(ENTORNO_POLIZAS_PRUEBA).filter(
      ([clave]) => !variables.includes(clave),
    ),
  );
