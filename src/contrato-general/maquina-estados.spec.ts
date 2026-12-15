import { environment } from 'src/environments/environment';
import { ROLES, TRANSICIONES, validarCambioEstado } from './maquina-estados';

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
  it('tiene el flujo de Rectoría (16 filas) e IDEXUD (16 filas) y ninguna otra unidad', () => {
    expect(TRANSICIONES[UE.RECTORIA]).toHaveLength(16);
    expect(TRANSICIONES[UE.IDEXUD]).toHaveLength(16);
    expect(Object.keys(TRANSICIONES).map(Number).sort()).toEqual(
      [UE.RECTORIA, UE.IDEXUD].sort(),
    );
  });

  it('acepta cada fila activa de la tabla desde su origen, con su rol', () => {
    [UE.RECTORIA, UE.IDEXUD].forEach((unidad) =>
      TRANSICIONES[unidad]
        // Las filas que pasan por un estado aún sin id en Parámetros (0) están inactivas.
        .filter((t) => t.destino !== 0 && !t.origen.includes(0))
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

  // Solo aplica mientras Parámetros no cree AJUSTE_CONTRATISTA (id 0).
  (EI.AJUSTE_CONTRATISTA === 0 ? it : it.skip)(
    'no acepta transiciones hacia o desde un estado sin id (AJUSTE_CONTRATISTA en 0)',
    () => {
      expect(
        validarCambioEstado(
          UE.RECTORIA,
          EI.FIRMADO_CONTRATISTA,
          0,
          EG.SUSCRITO,
          ROLES.ABOGADO_RECTORIA,
        ),
      ).toEqual({ permitido: false, motivo: 'estado' });
      expect(
        validarCambioEstado(
          UE.RECTORIA,
          0,
          EI.EN_FIRMA_CONTRATISTA,
          EG.SUSCRITO,
          ROLES.ABOGADO_RECTORIA,
        ),
      ).toEqual({ permitido: false, motivo: 'estado' });
    },
  );

  // Solo aplica mientras Parámetros no cree SIN_APROBACION_JEFE (id 0).
  (EI.SIN_APROBACION_JEFE === 0 ? it : it.skip)(
    'no acepta continuar sin aprobación del jefe mientras SIN_APROBACION_JEFE esté en 0 (#437)',
    () => {
      expect(
        validarCambioEstado(
          UE.RECTORIA,
          EI.EN_REVISION_JEFE,
          0,
          EG.POR_SUSCRIBIR,
          ROLES.JEFE_RECTORIA,
        ),
      ).toEqual({ permitido: false, motivo: 'estado' });
    },
  );
});

describe('sin aprobación del jefe en Rectoría, C15/C16 (#437), con el id de Parámetros', () => {
  const ID_SIN_APROBACION = 99998;
  let validar: typeof validarCambioEstado;
  let estadosInternos: Record<string, number>;
  let idOriginal: number;

  beforeAll(() => {
    // La tabla se carga de nuevo en una copia aislada de los módulos, ya con el id asignado.
    // El environment, por el jest.mock de arriba, es el mismo objeto que usa el resto del
    // archivo: el id se restaura en afterAll para que no se filtre a otras pruebas.
    jest.isolateModules(() => {
      estadosInternos = require('src/environments/environment').environment
        .ESTADOS_INTERNOS;
      idOriginal = estadosInternos.SIN_APROBACION_JEFE;
      estadosInternos.SIN_APROBACION_JEFE = ID_SIN_APROBACION;
      validar = require('./maquina-estados').validarCambioEstado;
    });
  });

  afterAll(() => {
    estadosInternos.SIN_APROBACION_JEFE = idOriginal;
  });

  it('C15: el jefe de Rectoría pasa de EN_REVISION_JEFE a SIN_APROBACION_JEFE, sin APROBADO_JEFE', () => {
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

  it('C16: desde SIN_APROBACION_JEFE continúa a EN_FIRMA_ORDENADOR (SUSCRITO)', () => {
    expect(
      validar(
        UE.RECTORIA,
        ID_SIN_APROBACION,
        EI.EN_FIRMA_ORDENADOR,
        EG.SUSCRITO,
        ROLES.JEFE_RECTORIA,
      ),
    ).toMatchObject({ permitido: true });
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
