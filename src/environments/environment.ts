export const environment = {
  ESTADOS_GENERALES: {
    POR_SUSCRIBIR: 6773,
    SUSCRITO: 6774,
    DECLINADO: 6775,
  },
  // Estados internos del flujo de aprobación de la minuta: los mismos ids del MF
  // (environment.ESTADOS_INTERNOS de gestion_contractual_mf).
  ESTADOS_INTERNOS: {
    BORRADOR: 6799,
    EN_REVISION_JEFE: 6800,
    APROBADO_JEFE: 6809,
    // Rectoría: el jefe no da su visto bueno y el contrato continúa (#437). No es una aprobación.
    ENVIADO_SIN_APROBACION: 6821,
    // Rectoría: ordenador y contratista firman en paralelo; cada uno toma el contrato para firma.
    EN_REVISION_CONTRAPARTES: 8471,
    // Rectoría: fin de la máquina cuando firman las dos partes (C17).
    MINUTA_APROBADA: 6817,
    EN_REVISION_ORDENADOR: 0, // IDEXUD
    REVISADO_ORDENADOR: 0, // IDEXUD. APROBADO_ORDENADOR en los diagramas de estados
    EN_FIRMA_ORDENADOR: 6801,
    FIRMADO_ORDENADOR: 6808,
    EN_FIRMA_CONTRATISTA: 6802,
    FIRMADO_CONTRATISTA: 6804,
    // IDEXUD (matriz v5)
    EN_REVISION_SUPERVISOR: 6822,
    APROBADO_SUPERVISOR: 8494,
    // IDEXUD: validación de la minuta firmada por el contratista (E9–E12, E14).
    EN_VALIDACION_FIRMA_SUPERVISOR: 8551,
    VALIDADA_SUPERVISOR: 8552,
    EN_REVISION_ABOGADO: 8495,
    APROBADO_ABOGADO: 8496,
    FIRMADO_JEFE: 8497,
    FIRMAS_COMPLETAS: 6817,
    RECHAZADO: 6803,
    DECLINADO: 6807,
  },
  UNIDADES_EJECUTORAS: {
    RECTORIA: 6818,
    IDEXUD: 6819,
  },
};
