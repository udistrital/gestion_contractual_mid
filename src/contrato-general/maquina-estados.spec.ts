import { environment } from 'src/environments/environment';
import {
  firmasDeLaRonda,
  puedeCerrarseTrasFirma,
  registraElServidor,
  ROLES,
  TRANSICIONES,
  validarCambioEstado,
} from './maquina-estados';

jest.mock(
  'src/environments/environment',
  () => jest.requireActual('../environments/environment'),
  { virtual: true },
);

const {
  ESTADOS_INTERNOS: EI,
  ESTADOS_GENERALES: EG,
  UNIDADES_EJECUTORAS: UE,
} = environment;

describe('maquina-estados del MID (copia de la tabla del MF)', () => {
  it('tiene el flujo de Rectoría (17 filas) e IDEXUD (19 filas) y ninguna otra unidad', () => {
    expect(TRANSICIONES[UE.RECTORIA]).toHaveLength(17);
    expect(TRANSICIONES[UE.IDEXUD]).toHaveLength(19);
    expect(Object.keys(TRANSICIONES).map(Number).sort()).toEqual(
      [UE.RECTORIA, UE.IDEXUD].sort(),
    );
  });

  it('acepta cada fila activa de la tabla desde su origen, con su rol', () => {
    [UE.RECTORIA, UE.IDEXUD].forEach((unidad) =>
      TRANSICIONES[unidad]
        // Las filas que pasan por un estado aún sin id en Parámetros (0) están inactivas, y
        // las que registra el MID (C17) no las acepta de un cliente.
        .filter(
          (t) =>
            t.destino !== 0 && !t.origen.includes(0) && !registraElServidor(t),
        )
        .forEach((t) =>
          t.origen.forEach((origen) =>
            (t.roles.length ? t.roles : ['CUALQUIERA']).forEach((rol) =>
              expect(
                validarCambioEstado(
                  unidad,
                  origen,
                  t.destino,
                  t.estadoGeneral,
                  rol,
                  // IDEXUD: las filas del tramo SUSCRITO (E10–E12) requieren la firma del contratista.
                  t.tramo === 'suscrito'
                    ? [EI.FIRMADO_CONTRATISTA, origen]
                    : undefined,
                ),
              ).toEqual({ permitido: true, transicion: t }),
            ),
          ),
        ),
    );
  });

  it('unidad sin flujo', () => {
    expect(
      validarCambioEstado(
        6820,
        null,
        EI.BORRADOR,
        EG.POR_SUSCRIBIR,
        ROLES.ABOGADO_RECTORIA,
      ),
    ).toEqual({ permitido: false, motivo: 'unidad' });
  });

  it('estado: destino no permitido desde el actual o con otro estado general', () => {
    expect(
      validarCambioEstado(
        UE.RECTORIA,
        EI.BORRADOR,
        EI.APROBADO_JEFE,
        EG.POR_SUSCRIBIR,
        ROLES.JEFE_RECTORIA,
      ),
    ).toEqual({ permitido: false, motivo: 'estado' });
    expect(
      validarCambioEstado(
        UE.RECTORIA,
        EI.EN_REVISION_JEFE,
        EI.APROBADO_JEFE,
        EG.SUSCRITO,
        ROLES.JEFE_RECTORIA,
      ),
    ).toEqual({ permitido: false, motivo: 'estado' });
    // E13 de IDEXUD no tiene rechazo.
    expect(
      validarCambioEstado(
        UE.IDEXUD,
        EI.EN_FIRMA_ORDENADOR,
        EI.RECHAZADO,
        EG.POR_SUSCRIBIR,
        ROLES.ORDENADOR,
      ),
    ).toEqual({ permitido: false, motivo: 'estado' });
  });

  it('rol: la transición existe pero el rol no está autorizado (incluido el jefe de la otra unidad)', () => {
    expect(
      validarCambioEstado(
        UE.RECTORIA,
        EI.EN_REVISION_JEFE,
        EI.APROBADO_JEFE,
        EG.POR_SUSCRIBIR,
        ROLES.JEFE_IDEXUD,
      ),
    ).toEqual({ permitido: false, motivo: 'rol' });
  });
});

describe('Rectoría con los ids de Parámetros: sin aprobación del jefe y tomar para firma', () => {
  const ID_SIN_APROBACION = 99998;
  const ID_CONTRAPARTES = 99997;
  const ID_MINUTA_APROBADA = 99996;
  let validar: typeof validarCambioEstado;
  let cierre: typeof import('./maquina-estados').cierreTrasFirma;
  let puedeCerrarse: typeof puedeCerrarseTrasFirma;
  let estadosInternos: Record<string, number>;
  let idOriginal: number;
  let idContrapartesOriginal: number;
  let idMinutaOriginal: number;

  beforeAll(() => {
    // La tabla se carga de nuevo en una copia aislada de los módulos, ya con el id asignado.
    // El environment, por el jest.mock de arriba, es el mismo objeto que usa el resto del
    // archivo: el id se restaura en afterAll para que no se filtre a otras pruebas.
    jest.isolateModules(() => {
      estadosInternos = require('src/environments/environment').environment
        .ESTADOS_INTERNOS;
      idOriginal = estadosInternos.ENVIADO_SIN_APROBACION;
      idContrapartesOriginal = estadosInternos.EN_REVISION_CONTRAPARTES;
      idMinutaOriginal = estadosInternos.MINUTA_APROBADA;
      estadosInternos.ENVIADO_SIN_APROBACION = ID_SIN_APROBACION;
      estadosInternos.EN_REVISION_CONTRAPARTES = ID_CONTRAPARTES;
      estadosInternos.MINUTA_APROBADA = ID_MINUTA_APROBADA;
      const maquina = require('./maquina-estados');
      validar = maquina.validarCambioEstado;
      cierre = maquina.cierreTrasFirma;
      puedeCerrarse = maquina.puedeCerrarseTrasFirma;
    });
  });

  afterAll(() => {
    estadosInternos.ENVIADO_SIN_APROBACION = idOriginal;
    estadosInternos.EN_REVISION_CONTRAPARTES = idContrapartesOriginal;
    estadosInternos.MINUTA_APROBADA = idMinutaOriginal;
  });

  it('C6: el jefe de Rectoría pasa de EN_REVISION_JEFE a ENVIADO_SIN_APROBACION, sin APROBADO_JEFE', () => {
    const resultado = validar(
      UE.RECTORIA,
      EI.EN_REVISION_JEFE,
      ID_SIN_APROBACION,
      EG.POR_SUSCRIBIR,
      ROLES.JEFE_RECTORIA,
    );
    expect(resultado).toMatchObject({
      permitido: true,
      transicion: { evento: 'continuar-sin-aprobacion' },
    });
  });

  it('C8: desde ENVIADO_SIN_APROBACION continúa a EN_REVISION_CONTRAPARTES (SUSCRITO)', () => {
    expect(
      validar(
        UE.RECTORIA,
        ID_SIN_APROBACION,
        ID_CONTRAPARTES,
        EG.SUSCRITO,
        ROLES.JEFE_RECTORIA,
      ),
    ).toMatchObject({ permitido: true });
  });

  it('el jefe aprueba y envía a firma de las partes: APROBADO_JEFE a EN_REVISION_CONTRAPARTES (SUSCRITO)', () => {
    expect(
      validar(
        UE.RECTORIA,
        EI.APROBADO_JEFE,
        ID_CONTRAPARTES,
        EG.SUSCRITO,
        ROLES.JEFE_RECTORIA,
      ),
    ).toMatchObject({ permitido: true, transicion: { evento: 'enviar-a-ordenador' } });
    // Ya no va directo a la firma del ordenador.
    expect(
      validar(
        UE.RECTORIA,
        EI.APROBADO_JEFE,
        EI.EN_FIRMA_ORDENADOR,
        EG.SUSCRITO,
        ROLES.JEFE_RECTORIA,
      ),
    ).toEqual({ permitido: false, motivo: 'estado' });
  });

  it('tomar para firma: el ordenador pasa a EN_FIRMA_ORDENADOR y el contratista a EN_FIRMA_CONTRATISTA', () => {
    expect(
      validar(
        UE.RECTORIA,
        ID_CONTRAPARTES,
        EI.EN_FIRMA_ORDENADOR,
        EG.SUSCRITO,
        ROLES.ORDENADOR,
      ),
    ).toMatchObject({ permitido: true, transicion: { evento: 'tomar-para-firma' } });
    expect(
      validar(
        UE.RECTORIA,
        ID_CONTRAPARTES,
        EI.EN_FIRMA_CONTRATISTA,
        EG.SUSCRITO,
        ROLES.PROVEEDOR,
      ),
    ).toMatchObject({ permitido: true, transicion: { evento: 'tomar-para-firma' } });
  });

  it('tomar para firma: cada parte solo toma su firma y ningún otro rol puede tomarlo', () => {
    expect(
      validar(
        UE.RECTORIA,
        ID_CONTRAPARTES,
        EI.EN_FIRMA_CONTRATISTA,
        EG.SUSCRITO,
        ROLES.ORDENADOR,
      ),
    ).toEqual({ permitido: false, motivo: 'rol' });
    [ROLES.PROVEEDOR, ROLES.JEFE_RECTORIA, ROLES.ABOGADO_RECTORIA].forEach((rol) =>
      expect(
        validar(
          UE.RECTORIA,
          ID_CONTRAPARTES,
          EI.EN_FIRMA_ORDENADOR,
          EG.SUSCRITO,
          rol,
        ),
      ).toEqual({ permitido: false, motivo: 'rol' }),
    );
  });

  it('tomar para firma: cuando una parte ya lo tomó, la otra no puede tomarlo', () => {
    expect(
      validar(
        UE.RECTORIA,
        EI.EN_FIRMA_ORDENADOR,
        EI.EN_FIRMA_CONTRATISTA,
        EG.SUSCRITO,
        ROLES.PROVEEDOR,
      ),
    ).toEqual({ permitido: false, motivo: 'estado' });
    expect(
      validar(
        UE.RECTORIA,
        EI.EN_FIRMA_CONTRATISTA,
        EI.EN_FIRMA_ORDENADOR,
        EG.SUSCRITO,
        ROLES.ORDENADOR,
      ),
    ).toEqual({ permitido: false, motivo: 'estado' });
  });

  describe('tras la primera firma (C15, C16) y al completar las dos (C17)', () => {
    // Historial de cada camino, del más antiguo al actual.
    const ordenadorPrimero = () => [
      ID_CONTRAPARTES,
      EI.EN_FIRMA_ORDENADOR,
      EI.FIRMADO_ORDENADOR,
    ];
    const contratistaPrimero = () => [
      ID_CONTRAPARTES,
      EI.EN_FIRMA_CONTRATISTA,
      EI.FIRMADO_CONTRATISTA,
    ];

    it('C15: firmó el ordenador; solo el contratista lo toma para su firma', () => {
      const tomar = (rol: string) =>
        validar(
          UE.RECTORIA,
          EI.FIRMADO_ORDENADOR,
          EI.EN_FIRMA_CONTRATISTA,
          EG.SUSCRITO,
          rol,
          ordenadorPrimero(),
        );
      expect(tomar(ROLES.PROVEEDOR)).toEqual({
        permitido: true,
        transicion: expect.objectContaining({ evento: 'tomar-para-firma' }),
      });
      // El ordenador ya no envía al contratista: esa fila salió de la tabla.
      expect(tomar(ROLES.ORDENADOR)).toEqual({ permitido: false, motivo: 'rol' });
    });

    it('C16: firmó el contratista; solo el ordenador lo toma para su firma', () => {
      const tomar = (rol: string) =>
        validar(
          UE.RECTORIA,
          EI.FIRMADO_CONTRATISTA,
          EI.EN_FIRMA_ORDENADOR,
          EG.SUSCRITO,
          rol,
          contratistaPrimero(),
        );
      expect(tomar(ROLES.ORDENADOR)).toEqual({
        permitido: true,
        transicion: expect.objectContaining({ evento: 'tomar-para-firma' }),
      });
      expect(tomar(ROLES.PROVEEDOR)).toEqual({ permitido: false, motivo: 'rol' });
    });

    it('el abogado(a) ya no cierra el contrato tras la firma del contratista', () => {
      expect(
        validar(
          UE.RECTORIA,
          EI.FIRMADO_CONTRATISTA,
          EI.FIRMAS_COMPLETAS,
          EG.SUSCRITO,
          ROLES.ABOGADO_RECTORIA,
          contratistaPrimero(),
        ),
      ).toEqual({ permitido: false, motivo: 'estado' });
    });

    it('C17: con las dos firmas de la ronda el MID cierra en MINUTA_APROBADA; ningún cliente puede registrarlo', () => {
      const ambas = [
        ...ordenadorPrimero(),
        EI.EN_FIRMA_CONTRATISTA,
        EI.FIRMADO_CONTRATISTA,
      ];
      expect(cierre(UE.RECTORIA, EI.FIRMADO_CONTRATISTA, ambas)).toEqual(
        expect.objectContaining({
          evento: 'automatico',
          roles: [],
          destino: ID_MINUTA_APROBADA,
          estadoGeneral: EG.SUSCRITO,
        }),
      );
      Object.values(ROLES).forEach((rol) =>
        expect(
          validar(
            UE.RECTORIA,
            EI.FIRMADO_CONTRATISTA,
            ID_MINUTA_APROBADA,
            EG.SUSCRITO,
            rol,
            ambas,
          ),
        ).toEqual({ permitido: false, motivo: 'rol' }),
      );
      // Con las dos firmas, ninguna parte vuelve a tomarlo.
      expect(
        validar(
          UE.RECTORIA,
          EI.FIRMADO_CONTRATISTA,
          EI.EN_FIRMA_ORDENADOR,
          EG.SUSCRITO,
          ROLES.ORDENADOR,
          ambas,
        ),
      ).toEqual({ permitido: false, motivo: 'estado' });
    });

    it('el MID solo lee el historial para el cierre tras una firma de Rectoría', () => {
      expect(puedeCerrarse(UE.RECTORIA, EI.FIRMADO_ORDENADOR)).toBe(true);
      expect(puedeCerrarse(UE.RECTORIA, EI.FIRMADO_CONTRATISTA)).toBe(true);
      expect(puedeCerrarse(UE.RECTORIA, EI.EN_FIRMA_ORDENADOR)).toBe(false);
      expect(puedeCerrarse(UE.RECTORIA, ID_CONTRAPARTES)).toBe(false);
      // IDEXUD no tiene cierre del servidor: su paso automático lo encadena el MF.
      expect(puedeCerrarse(UE.IDEXUD, EI.FIRMADO_CONTRATISTA)).toBe(false);
    });

    it('C17 no se registra mientras falte una firma', () => {
      expect(cierre(UE.RECTORIA, EI.FIRMADO_ORDENADOR, ordenadorPrimero())).toBeNull();
      expect(
        validar(
          UE.RECTORIA,
          EI.FIRMADO_ORDENADOR,
          ID_MINUTA_APROBADA,
          EG.SUSCRITO,
          ROLES.ORDENADOR,
          ordenadorPrimero(),
        ),
      ).toEqual({ permitido: false, motivo: 'estado' });
      // Sin historial solo cuenta el estado actual: falta la otra firma.
      expect(
        validar(
          UE.RECTORIA,
          EI.FIRMADO_ORDENADOR,
          ID_MINUTA_APROBADA,
          EG.SUSCRITO,
          ROLES.ORDENADOR,
        ),
      ).toEqual({ permitido: false, motivo: 'estado' });
    });

    it('las firmas de una ronda anterior (antes de un rechazo) no cuentan', () => {
      const historial = [
        ...ordenadorPrimero(),
        EI.EN_FIRMA_CONTRATISTA,
        EI.RECHAZADO,
        EI.EN_REVISION_JEFE,
        EI.APROBADO_JEFE,
        ...contratistaPrimero(),
      ];
      expect(firmasDeLaRonda(historial)).toEqual({
        ordenador: false,
        contratista: true,
      });
      expect(
        validar(
          UE.RECTORIA,
          EI.FIRMADO_CONTRATISTA,
          EI.EN_FIRMA_ORDENADOR,
          EG.SUSCRITO,
          ROLES.ORDENADOR,
          historial,
        ),
      ).toEqual(expect.objectContaining({ permitido: true }));
    });

    it('sin EN_REVISION_CONTRAPARTES en el historial (flujo anterior), el rechazo también cierra la ronda', () => {
      const historial = [
        EI.BORRADOR,
        EI.EN_REVISION_JEFE,
        EI.APROBADO_JEFE,
        EI.EN_FIRMA_CONTRATISTA,
        EI.FIRMADO_CONTRATISTA,
        EI.RECHAZADO,
        EI.EN_REVISION_JEFE,
        EI.APROBADO_JEFE,
        EI.EN_FIRMA_ORDENADOR,
        EI.FIRMADO_ORDENADOR,
      ];
      expect(firmasDeLaRonda(historial)).toEqual({
        ordenador: true,
        contratista: false,
      });
      // Falta la firma del contratista: C15 y no el cierre (C17).
      expect(
        validar(
          UE.RECTORIA,
          EI.FIRMADO_ORDENADOR,
          EI.EN_FIRMA_CONTRATISTA,
          EG.SUSCRITO,
          ROLES.PROVEEDOR,
          historial,
        ),
      ).toEqual(expect.objectContaining({ permitido: true }));
      expect(
        validar(
          UE.RECTORIA,
          EI.FIRMADO_ORDENADOR,
          ID_MINUTA_APROBADA,
          EG.SUSCRITO,
          ROLES.PROVEEDOR,
          historial,
        ),
      ).toEqual({ permitido: false, motivo: 'estado' });
    });
  });

  it('rol: el abogado(a) de Rectoría y el jefe de IDEXUD no pueden registrarlo', () => {
    [ROLES.ABOGADO_RECTORIA, ROLES.JEFE_IDEXUD].forEach((rol) =>
      expect(
        validar(
          UE.RECTORIA,
          EI.EN_REVISION_JEFE,
          ID_SIN_APROBACION,
          EG.POR_SUSCRIBIR,
          rol,
        ),
      ).toEqual({ permitido: false, motivo: 'rol' }),
    );
  });

  it('estado: no se permite desde otro estado ni en IDEXUD', () => {
    expect(
      validar(
        UE.RECTORIA,
        EI.BORRADOR,
        ID_SIN_APROBACION,
        EG.POR_SUSCRIBIR,
        ROLES.JEFE_RECTORIA,
      ),
    ).toEqual({ permitido: false, motivo: 'estado' });
    expect(
      validar(
        UE.IDEXUD,
        EI.EN_REVISION_JEFE,
        ID_SIN_APROBACION,
        EG.POR_SUSCRIBIR,
        ROLES.JEFE_IDEXUD,
      ),
    ).toEqual({ permitido: false, motivo: 'estado' });
  });
});

describe('IDEXUD (matriz v5) con los ids de los estados nuevos', () => {
  const ID = {
    EN_REVISION_SUPERVISOR: 99001,
    APROBADO_SUPERVISOR: 99002,
    EN_REVISION_ABOGADO: 99003,
    APROBADO_ABOGADO: 99004,
    FIRMADO_JEFE: 99005,
  };
  let maquina: typeof import('./maquina-estados');
  let estadosInternos: Record<string, number>;
  let originales: Record<string, number>;
  // Historiales del más antiguo al actual.
  const enPorSuscribir = [EI.BORRADOR, ID.EN_REVISION_SUPERVISOR];
  const enSuscrito = [
    ...enPorSuscribir,
    ID.APROBADO_SUPERVISOR,
    EI.EN_FIRMA_CONTRATISTA,
    EI.FIRMADO_CONTRATISTA,
    ID.EN_REVISION_SUPERVISOR,
  ];

  beforeAll(() => {
    // Igual que arriba: copia aislada de la tabla con los ids asignados, restaurados en afterAll.
    jest.isolateModules(() => {
      estadosInternos = require('src/environments/environment').environment
        .ESTADOS_INTERNOS;
      originales = Object.fromEntries(
        Object.keys(ID).map((clave) => [clave, estadosInternos[clave]]),
      );
      Object.assign(estadosInternos, ID);
      maquina = require('./maquina-estados');
    });
  });

  afterAll(() => Object.assign(estadosInternos, originales));

  it('el MID lee el historial en los estados del supervisor, que se usan en los dos tramos', () => {
    expect(
      maquina.requiereHistorial(UE.IDEXUD, ID.EN_REVISION_SUPERVISOR),
    ).toBe(true);
    expect(maquina.requiereHistorial(UE.IDEXUD, ID.APROBADO_SUPERVISOR)).toBe(
      true,
    );
    expect(maquina.requiereHistorial(UE.IDEXUD, EI.EN_REVISION_JEFE)).toBe(
      false,
    );
    expect(maquina.tramoDelHistorial(enPorSuscribir)).toBe('porSuscribir');
    expect(maquina.tramoDelHistorial(enSuscrito)).toBe('suscrito');
  });

  it('E4 en POR SUSCRIBIR y E10 en SUSCRITO: el estado general debe ser el del tramo', () => {
    const aprobar = (general: number, historial: number[]) =>
      maquina.validarCambioEstado(
        UE.IDEXUD,
        ID.EN_REVISION_SUPERVISOR,
        ID.APROBADO_SUPERVISOR,
        general,
        ROLES.SUPERVISOR,
        historial,
      );
    expect(aprobar(EG.POR_SUSCRIBIR, enPorSuscribir).permitido).toBe(true);
    expect(aprobar(EG.SUSCRITO, enSuscrito).permitido).toBe(true);
    expect(aprobar(EG.SUSCRITO, enPorSuscribir)).toEqual({
      permitido: false,
      motivo: 'estado',
    });
    expect(aprobar(EG.POR_SUSCRIBIR, enSuscrito)).toEqual({
      permitido: false,
      motivo: 'estado',
    });
  });

  it('E5 y E11: el rechazo del supervisor va a RECHAZADO o a la firma del contratista según el tramo', () => {
    const rechazo = (destino: number, historial: number[]) =>
      maquina.validarCambioEstado(
        UE.IDEXUD,
        ID.EN_REVISION_SUPERVISOR,
        destino,
        EG.POR_SUSCRIBIR,
        ROLES.SUPERVISOR,
        historial,
      ).permitido;
    expect(rechazo(EI.RECHAZADO, enPorSuscribir)).toBe(true);
    expect(rechazo(EI.EN_FIRMA_CONTRATISTA, enPorSuscribir)).toBe(false);
    expect(rechazo(EI.EN_FIRMA_CONTRATISTA, enSuscrito)).toBe(true);
    expect(rechazo(EI.RECHAZADO, enSuscrito)).toBe(false);
  });

  it('E9 y E18: los pasos automáticos los registra quien encadena la firma', () => {
    expect(
      maquina.validarCambioEstado(
        UE.IDEXUD,
        EI.FIRMADO_CONTRATISTA,
        ID.EN_REVISION_SUPERVISOR,
        EG.SUSCRITO,
        ROLES.PROVEEDOR,
      ).permitido,
    ).toBe(true);
    expect(
      maquina.validarCambioEstado(
        UE.IDEXUD,
        ID.FIRMADO_JEFE,
        EI.MINUTA_APROBADA,
        EG.SUSCRITO,
        ROLES.JEFE_IDEXUD,
      ).permitido,
    ).toBe(true);
  });

  it('el supervisor no actúa en Rectoría ni el jefe de Rectoría en IDEXUD', () => {
    expect(
      maquina.validarCambioEstado(
        UE.IDEXUD,
        ID.EN_REVISION_SUPERVISOR,
        ID.APROBADO_SUPERVISOR,
        EG.POR_SUSCRIBIR,
        ROLES.JEFE_RECTORIA,
        enPorSuscribir,
      ),
    ).toEqual({ permitido: false, motivo: 'rol' });
    expect(
      maquina.validarCambioEstado(
        UE.RECTORIA,
        EI.EN_REVISION_JEFE,
        EI.APROBADO_JEFE,
        EG.POR_SUSCRIBIR,
        ROLES.SUPERVISOR,
      ),
    ).toEqual({ permitido: false, motivo: 'rol' });
  });
});
