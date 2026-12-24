import { environment } from 'src/environments/environment';
import { ROLES } from '../contrato-general/maquina-estados';
import {
  accionesPermitidasPoliza,
  CODIGOS_ESTADO_POLIZA,
  CodigoEstadoPoliza,
  esRolFijo,
  ESTADOS_POLIZA_EDITABLES,
  EVENTOS_CAMBIO_ESTADO_POLIZA,
  rolDelActor,
  ROLES_REGISTRO_POLIZA,
  tieneFlujoPoliza,
  TRANSICIONES_POLIZA,
  validarEventoPoliza,
} from './maquina-estados-poliza';

const RECTORIA = environment.UNIDADES_EJECUTORAS.RECTORIA;
const IDEXUD = environment.UNIDADES_EJECUTORAS.IDEXUD;
const ABOGADO = ROLES.ABOGADO_RECTORIA;
const JEFE = ROLES.JEFE_RECTORIA;
const SUPERVISOR = 'SUPERVISOR_POLIZA_PRUEBA';

describe('Máquina de estados de la póliza (#447)', () => {
  it('tiene los siete estados acordados con el analista', () => {
    expect(CODIGOS_ESTADO_POLIZA).toEqual([
      'POR_REGISTRAR_ACTA',
      'REGISTRADA',
      'EN_REVISION_JEFE',
      'ACTA_APROBADA_JEFE',
      'EN_REVISION_SUPERVISOR',
      'ACTA_APROBADA_SUPERVISOR',
      'RECHAZADA',
    ]);
  });

  it('solo Rectoría tiene el flujo; IDEXUD conserva el registro de pólizas', () => {
    expect(tieneFlujoPoliza(RECTORIA)).toBe(true);
    expect(tieneFlujoPoliza(IDEXUD)).toBe(false);
    expect(ROLES_REGISTRO_POLIZA[RECTORIA]).toEqual([ABOGADO]);
    expect(ROLES_REGISTRO_POLIZA[IDEXUD]).toEqual([ROLES.ABOGADO_IDEXUD]);
  });

  it('cada fila va a un estado conocido y sale de estados conocidos o de null', () => {
    TRANSICIONES_POLIZA[RECTORIA].forEach((t) => {
      expect(CODIGOS_ESTADO_POLIZA).toContain(t.destino);
      t.origen.forEach((o) => {
        if (o !== null) expect(CODIGOS_ESTADO_POLIZA).toContain(o);
      });
    });
  });

  it('ACTA_APROBADA_SUPERVISOR es final y solo se edita antes de la revisión', () => {
    const salidas = TRANSICIONES_POLIZA[RECTORIA].filter((t) =>
      t.origen.includes('ACTA_APROBADA_SUPERVISOR'),
    );
    expect(salidas).toEqual([]);
    expect(ESTADOS_POLIZA_EDITABLES).toEqual([
      'POR_REGISTRAR_ACTA',
      'REGISTRADA',
      'RECHAZADA',
    ]);
  });

  it('POST /polizas/estados acepta registrar-acta, enviar-a-jefe, aprobar y rechazar', () => {
    expect(EVENTOS_CAMBIO_ESTADO_POLIZA).toEqual([
      'registrar-acta',
      'enviar-a-jefe',
      'aprobar',
      'rechazar',
    ]);
  });

  it('roles por actor; el del supervisor viene de la configuración', () => {
    expect(rolDelActor(RECTORIA, 'abogado', null)).toBe(ABOGADO);
    expect(rolDelActor(RECTORIA, 'jefe', null)).toBe(JEFE);
    expect(rolDelActor(RECTORIA, 'supervisor', null)).toBeNull();
    expect(rolDelActor(RECTORIA, 'supervisor', SUPERVISOR)).toBe(SUPERVISOR);
    expect(esRolFijo(RECTORIA, JEFE)).toBe(true);
    expect(esRolFijo(RECTORIA, SUPERVISOR)).toBe(false);
  });

  describe('validarEventoPoliza', () => {
    const validar = (
      actual: CodigoEstadoPoliza | null,
      evento: string,
      rol: string,
      unidad = RECTORIA,
    ) => validarEventoPoliza(unidad, actual, evento, rol, SUPERVISOR);

    it.each([
      [null, 'registrar', ABOGADO, 'POR_REGISTRAR_ACTA'],
      ['POR_REGISTRAR_ACTA', 'registrar-acta', ABOGADO, 'REGISTRADA'],
      ['REGISTRADA', 'enviar-a-jefe', ABOGADO, 'EN_REVISION_JEFE'],
      ['RECHAZADA', 'enviar-a-jefe', ABOGADO, 'EN_REVISION_JEFE'],
      ['EN_REVISION_JEFE', 'aprobar', JEFE, 'ACTA_APROBADA_JEFE'],
      ['ACTA_APROBADA_JEFE', 'aprobar', JEFE, 'ACTA_APROBADA_JEFE'],
      [
        'EN_REVISION_SUPERVISOR',
        'aprobar',
        SUPERVISOR,
        'ACTA_APROBADA_SUPERVISOR',
      ],
      ['EN_REVISION_JEFE', 'rechazar', JEFE, 'RECHAZADA'],
      ['EN_REVISION_SUPERVISOR', 'rechazar', SUPERVISOR, 'RECHAZADA'],
    ] as const)('%s --%s (%s)--> %s', (actual, evento, rol, destino) => {
      expect(validar(actual, evento, rol)).toMatchObject({
        permitido: true,
        transicion: { destino },
      });
    });

    it('aprobar del jefe continúa a EN_REVISION_SUPERVISOR y reemplaza el acta', () => {
      expect(validar('EN_REVISION_JEFE', 'aprobar', JEFE)).toMatchObject({
        transicion: {
          siguiente: 'EN_REVISION_SUPERVISOR',
          acta: 'reemplazar',
          actor: 'jefe',
        },
      });
      expect(validar('REGISTRADA', 'enviar-a-jefe', ABOGADO)).toMatchObject({
        transicion: { acta: 'exigir-activa' },
      });
      // Desde RECHAZADA el envío lleva el acta corregida, que reemplaza la anterior.
      expect(validar('RECHAZADA', 'enviar-a-jefe', ABOGADO)).toMatchObject({
        transicion: {
          acta: 'reemplazar',
          actividad: 'Cargar acta corregida y enviar al jefe',
        },
      });
      expect(
        validar('EN_REVISION_SUPERVISOR', 'aprobar', SUPERVISOR),
      ).toMatchObject({
        transicion: { actor: 'supervisor' },
      });
      expect(
        validar('EN_REVISION_SUPERVISOR', 'aprobar', SUPERVISOR),
      ).not.toHaveProperty('transicion.acta');
    });

    it('rechazar exige motivo', () => {
      expect(validar('EN_REVISION_JEFE', 'rechazar', JEFE)).toMatchObject({
        transicion: { requiereMotivo: true },
      });
    });

    it('unidad sin flujo → unidad', () => {
      expect(validar(null, 'registrar', ABOGADO, IDEXUD)).toEqual({
        permitido: false,
        motivo: 'unidad',
      });
    });

    it.each([
      ['REGISTRADA', 'registrar-acta', ABOGADO], // ya tiene acta: se edita o se envía
      ['EN_REVISION_JEFE', 'enviar-a-jefe', ABOGADO], // repetido
      ['POR_REGISTRAR_ACTA', 'enviar-a-jefe', ABOGADO], // sin acta
      ['RECHAZADA', 'registrar-acta', ABOGADO], // RECHAZADA no vuelve a REGISTRADA
      ['REGISTRADA', 'aprobar', JEFE], // aún no se envía
      ['EN_REVISION_SUPERVISOR', 'aprobar', JEFE], // el jefe repite aprobar
      ['EN_REVISION_SUPERVISOR', 'rechazar', JEFE], // ya no es su turno
      ['RECHAZADA', 'rechazar', SUPERVISOR], // repetido
      ['EN_REVISION_JEFE', 'rechazar', SUPERVISOR], // aún no es su turno
      ['ACTA_APROBADA_SUPERVISOR', 'aprobar', SUPERVISOR], // final
      [null, 'registrar-acta', ABOGADO], // póliza sin estado tratada aparte por el servicio
    ] as const)('%s --%s (%s)--> estado', (actual, evento, rol) => {
      expect(validar(actual, evento, rol)).toEqual({
        permitido: false,
        motivo: 'estado',
      });
    });

    it.each([
      ['EN_REVISION_JEFE', 'aprobar', ABOGADO],
      ['EN_REVISION_JEFE', 'rechazar', ROLES.ABOGADO_IDEXUD],
      ['REGISTRADA', 'enviar-a-jefe', JEFE],
      ['POR_REGISTRAR_ACTA', 'registrar-acta', ROLES.ABOGADO_IDEXUD],
      ['EN_REVISION_SUPERVISOR', 'aprobar', ABOGADO],
    ] as const)('%s --%s (%s)--> rol', (actual, evento, rol) => {
      expect(validar(actual, evento, rol)).toEqual({
        permitido: false,
        motivo: 'rol',
      });
    });

    it('sin rol de supervisor configurado, nadie ejecuta sus acciones', () => {
      expect(
        validarEventoPoliza(
          RECTORIA,
          'EN_REVISION_SUPERVISOR',
          'aprobar',
          SUPERVISOR,
          null,
        ),
      ).toEqual({ permitido: false, motivo: 'rol' });
    });
  });

  describe('accionesPermitidasPoliza', () => {
    const eventos = (
      actual: CodigoEstadoPoliza | null,
      roles: string[],
      actores = ['abogado', 'jefe', 'supervisor'] as const,
    ) =>
      accionesPermitidasPoliza(
        RECTORIA,
        actual,
        roles,
        actores,
        SUPERVISOR,
      ).map((t) => `${t.evento}:${t.actor}`);

    it('según estado, roles y actores verificados, sin registrar', () => {
      expect(eventos('POR_REGISTRAR_ACTA', [ABOGADO])).toEqual([
        'registrar-acta:abogado',
      ]);
      expect(eventos('REGISTRADA', [ABOGADO])).toEqual([
        'enviar-a-jefe:abogado',
      ]);
      expect(eventos('EN_REVISION_JEFE', [JEFE, ABOGADO])).toEqual([
        'aprobar:jefe',
        'rechazar:jefe',
      ]);
      expect(eventos('ACTA_APROBADA_JEFE', [JEFE])).toEqual(['aprobar:jefe']);
      expect(eventos('EN_REVISION_SUPERVISOR', [SUPERVISOR])).toEqual([
        'aprobar:supervisor',
        'rechazar:supervisor',
      ]);
      expect(
        eventos('EN_REVISION_SUPERVISOR', [SUPERVISOR], [
          'abogado',
          'jefe',
        ] as any),
      ).toEqual([]);
      expect(eventos('RECHAZADA', [ABOGADO])).toEqual([
        'enviar-a-jefe:abogado',
      ]);
      expect(
        eventos('ACTA_APROBADA_SUPERVISOR', [ABOGADO, JEFE, SUPERVISOR]),
      ).toEqual([]);
      expect(eventos(null, [ABOGADO])).toEqual([]);
    });
  });
});
