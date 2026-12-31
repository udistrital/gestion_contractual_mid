export const environment = {
  // Ids de los tipos de parámetro (parametros_crud).
  TIPOS_PARAMETRO: {
    TIPO_COMPROMISO: 111,
    TIPO_CONTRATO: 112,
    PERFIL_CONTRATISTA: 113,
    TIPOLOGIA_ESPECIFICA: 114,
    MODALIDAD_SELECCION: 115,
    REGIMEN_CONTRATACION: 116,
    PROCEDIMIENTO: 117,
    AMPARO: 118,
    CLASE_PROVEEDOR: 120,
    VIGENCIA: 121,
    TIPO_MONEDA: 122,
    TIPO_GASTO: 123,
    ORIGEN_RECURSOS: 124,
    ORIGEN_PRESUPUESTO: 125,
    TEMA_GASTO_INVERSION: 126,
    MEDIO_PAGO: 127,
    TIPO_PERSONA: 132,
    ESTADO_GENERAL: 137,
    ESTADO_INTERNO: 141,
    UNIDAD_EJECUTORA: 146,
  },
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
    RECHAZADO: 6803,
    DECLINADO: 6807,
  },
  UNIDADES_EJECUTORAS: {
    RECTORIA: 6818,
    IDEXUD: 6819,
  },
};
