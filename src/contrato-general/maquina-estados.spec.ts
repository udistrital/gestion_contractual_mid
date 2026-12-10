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
  it('tiene el flujo de Rectoría (14 filas) e IDEXUD (16 filas) y ninguna otra unidad', () => {
    expect(TRANSICIONES[UE.RECTORIA]).toHaveLength(14);
    expect(TRANSICIONES[UE.IDEXUD]).toHaveLength(16);
    expect(Object.keys(TRANSICIONES).map(Number).sort()).toEqual(
      [UE.RECTORIA, UE.IDEXUD].sort(),
    );
  });

  it('acepta cada fila activa de la tabla desde su origen, con su rol', () => {
    [UE.RECTORIA, UE.IDEXUD].forEach((unidad) =>
      TRANSICIONES[unidad]
        .filter(
          (t) =>
            t.destino !== EI.EN_AJUSTE_CONTRATISTA &&
            !t.origen.includes(EI.EN_AJUSTE_CONTRATISTA),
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

  // Solo aplica mientras Parámetros no cree EN_AJUSTE_CONTRATISTA (id 0).
  (EI.EN_AJUSTE_CONTRATISTA === 0 ? it : it.skip)(
    'no acepta transiciones hacia o desde un estado sin id (EN_AJUSTE_CONTRATISTA en 0)',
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
});
