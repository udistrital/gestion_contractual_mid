import { environment } from 'src/environments/environment';
import { ROLES } from '../contrato-general/maquina-estados';
import {
  accionesPermitidasPoliza,
  CODIGOS_ESTADO_POLIZA,
  EVENTOS_CAMBIO_ESTADO_POLIZA,
  rolesQueRegistran,
  tieneFlujoPoliza,
  TRANSICIONES_POLIZA,
  validarEventoPoliza,
} from './maquina-estados-poliza';

const RECTORIA = environment.UNIDADES_EJECUTORAS.RECTORIA;
const IDEXUD = environment.UNIDADES_EJECUTORAS.IDEXUD;
const ABOGADO = ROLES.ABOGADO_RECTORIA;
const JEFE = ROLES.JEFE_RECTORIA;

describe('Máquina de estados de la póliza (#447)', () => {
  it('solo Rectoría tiene el flujo en esta primera parte', () => {
    expect(tieneFlujoPoliza(RECTORIA)).toBe(true);
    expect(tieneFlujoPoliza(IDEXUD)).toBe(false);
    expect(Object.keys(TRANSICIONES_POLIZA)).toEqual([String(RECTORIA)]);
  });

  it('cada fila va a un estado conocido y sale de estados conocidos o de null', () => {
    TRANSICIONES_POLIZA[RECTORIA].forEach((t) => {
      expect(CODIGOS_ESTADO_POLIZA).toContain(t.destino);
      t.origen.forEach((o) => {
        if (o !== null) expect(CODIGOS_ESTADO_POLIZA).toContain(o);
      });
      expect(t.roles.length).toBeGreaterThan(0);
    });
  });

  it('POST /polizas/estados acepta enviar-a-jefe y devolver, no registrar', () => {
    expect(EVENTOS_CAMBIO_ESTADO_POLIZA).toEqual(['enviar-a-jefe', 'devolver']);
  });

  it('el abogado registra y edita; el jefe no', () => {
    expect(rolesQueRegistran(RECTORIA)).toEqual([ABOGADO]);
    expect(rolesQueRegistran(IDEXUD)).toEqual([]);
  });

  describe('validarEventoPoliza', () => {
    it.each([
      [null, 'registrar', ABOGADO, 'REGISTRADA'],
      ['REGISTRADA', 'enviar-a-jefe', ABOGADO, 'EN_REVISION_JEFE'],
      ['DEVUELTA', 'enviar-a-jefe', ABOGADO, 'EN_REVISION_JEFE'],
      ['EN_REVISION_JEFE', 'devolver', JEFE, 'DEVUELTA'],
    ] as const)('%s --%s (%s)--> %s', (actual, evento, rol, destino) => {
      const v = validarEventoPoliza(RECTORIA, actual, evento, rol);
      expect(v).toMatchObject({ permitido: true, transicion: { destino } });
    });

    it('marca enviar-a-jefe con documento y devolver con motivo', () => {
      const enviar = validarEventoPoliza(
        RECTORIA,
        'REGISTRADA',
        'enviar-a-jefe',
        ABOGADO,
      );
      const devolver = validarEventoPoliza(
        RECTORIA,
        'EN_REVISION_JEFE',
        'devolver',
        JEFE,
      );
      expect(enviar).toMatchObject({ transicion: { requiereDocumento: true } });
      expect(devolver).toMatchObject({ transicion: { requiereMotivo: true } });
    });

    it('unidad sin flujo → unidad', () => {
      expect(validarEventoPoliza(IDEXUD, null, 'registrar', ABOGADO)).toEqual({
        permitido: false,
        motivo: 'unidad',
      });
    });

    it.each([
      ['EN_REVISION_JEFE', 'enviar-a-jefe', ABOGADO], // repetido
      ['REGISTRADA', 'devolver', JEFE], // aún no se envía
      ['DEVUELTA', 'devolver', JEFE], // repetido
      [null, 'enviar-a-jefe', ABOGADO], // póliza anterior al flujo, sin estado
      ['REGISTRADA', 'registrar', ABOGADO], // ya registrada
      ['REGISTRADA', 'aprobar', JEFE], // aún no definido
    ] as const)('%s --%s (%s)--> estado', (actual, evento, rol) => {
      expect(validarEventoPoliza(RECTORIA, actual, evento, rol)).toEqual({
        permitido: false,
        motivo: 'estado',
      });
    });

    it.each([
      ['EN_REVISION_JEFE', 'devolver', ABOGADO],
      ['REGISTRADA', 'enviar-a-jefe', JEFE],
      [null, 'registrar', JEFE],
      ['REGISTRADA', 'enviar-a-jefe', ROLES.ABOGADO_IDEXUD],
    ] as const)('%s --%s (%s)--> rol', (actual, evento, rol) => {
      expect(validarEventoPoliza(RECTORIA, actual, evento, rol)).toEqual({
        permitido: false,
        motivo: 'rol',
      });
    });
  });

  describe('accionesPermitidasPoliza', () => {
    const eventos = (actual, roles: string[], unidad = RECTORIA) =>
      accionesPermitidasPoliza(unidad, actual, roles).map((t) => t.evento);

    it('según estado y roles, sin registrar', () => {
      expect(eventos(null, [ABOGADO])).toEqual([]);
      expect(eventos('REGISTRADA', [ABOGADO])).toEqual(['enviar-a-jefe']);
      expect(eventos('REGISTRADA', [JEFE])).toEqual([]);
      expect(eventos('EN_REVISION_JEFE', [JEFE, ABOGADO])).toEqual([
        'devolver',
      ]);
      expect(eventos('DEVUELTA', [ABOGADO])).toEqual(['enviar-a-jefe']);
      expect(eventos('REGISTRADA', [ABOGADO], IDEXUD)).toEqual([]);
    });
  });
});
