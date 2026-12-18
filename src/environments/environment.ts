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
    // TODO(#437): reemplazar por el id del parámetro cuando Parámetros lo cree (nombre propuesto)
    ENVIADO_SIN_APROBACION: 0,
    // Rectoría: ordenador y contratista firman en paralelo; cada uno toma el contrato para firma.
    // TODO(#437): reemplazar por el id del parámetro cuando Parámetros lo cree (nombre propuesto)
    EN_REVISION_CONTRAPARTES: 0,
    // Rectoría: fin de la máquina cuando firman las dos partes (C17).
    // TODO(#437): reemplazar por el id del parámetro cuando Parámetros lo cree (nombre propuesto)
    MINUTA_APROBADA: 0,
    EN_REVISION_ORDENADOR: 6821, // IDEXUD
    REVISADO_ORDENADOR: 6822, // IDEXUD. APROBADO_ORDENADOR en los diagramas de estados
    EN_FIRMA_ORDENADOR: 6801,
    FIRMADO_ORDENADOR: 6808,
    EN_FIRMA_CONTRATISTA: 6802,
    FIRMADO_CONTRATISTA: 6804,
    // TODO(#411): reemplazar por el id del parámetro cuando Parámetros lo cree (nombre propuesto)
    AJUSTE_CONTRATISTA: 0,
    FIRMAS_COMPLETAS: 6817,
    RECHAZADO: 6803,
    DECLINADO: 6807,
  },
  UNIDADES_EJECUTORAS: {
    RECTORIA: 6818,
    IDEXUD: 6819,
  },
};
