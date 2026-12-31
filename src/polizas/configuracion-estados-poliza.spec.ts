import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ENTORNO_POLIZAS_PRUEBA,
  ESTADOS_POLIZA_PRUEBA,
  ROL_SUPERVISOR_PRUEBA,
} from '../../test/utils/entorno-polizas';
import {
  codigoEstadoPoliza,
  exigirRolSupervisorPoliza,
  leerIdsEstadoPoliza,
  leerRolSupervisorPoliza,
  leerTipoDocumentoActaPoliza,
  VARIABLES_ESTADO_POLIZA,
} from './configuracion-estados-poliza';

const COMPLETA = ENTORNO_POLIZAS_PRUEBA;

const config = (valores: Record<string, unknown>) =>
  ({ get: (clave: string) => valores[clave] }) as unknown as ConfigService;

function error500(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(500);
    return (error as HttpException).getResponse()['Message'];
  }
  throw new Error('no lanzó');
}

describe('Configuración del flujo de pólizas (#447)', () => {
  it('una variable por estado', () => {
    expect(Object.values(VARIABLES_ESTADO_POLIZA)).toEqual([
      'POLIZA_ESTADO_POR_REGISTRAR_ACTA_ID',
      'POLIZA_ESTADO_ACTA_REGISTRADA_ID',
      'POLIZA_ESTADO_EN_REVISION_JEFE_ID',
      'POLIZA_ESTADO_ACTA_APROBADA_JEFE_ID',
      'POLIZA_ESTADO_EN_REVISION_SUPERVISOR_ID',
      'POLIZA_ESTADO_RECHAZADA_ID',
    ]);
  });

  it.each(['90005', '90004'])(
    'POLIZA_ESTADO_ACTA_APROBADA_SUPERVISOR_ID configurada (%s) no se lee ni causa error',
    (valor) => {
      expect(
        leerIdsEstadoPoliza(
          config({
            ...COMPLETA,
            POLIZA_ESTADO_ACTA_APROBADA_SUPERVISOR_ID: valor,
          }),
        ),
      ).toEqual(ESTADOS_POLIZA_PRUEBA);
    },
  );

  it('lee los ids, el tipo del acta y el rol del supervisor', () => {
    const ids = leerIdsEstadoPoliza(config(COMPLETA));
    expect(ids).toEqual(ESTADOS_POLIZA_PRUEBA);
    expect(codigoEstadoPoliza(ids, 90004)).toBe('EN_REVISION_SUPERVISOR');
    expect(codigoEstadoPoliza(ids, 6817)).toBeNull();
    expect(leerTipoDocumentoActaPoliza(config(COMPLETA))).toBe(90010);
    expect(leerRolSupervisorPoliza(config(COMPLETA))).toBe(
      ROL_SUPERVISOR_PRUEBA,
    );
  });

  it('500 con el nombre de cada variable que falta', () => {
    const mensaje = error500(() =>
      leerIdsEstadoPoliza(
        config({
          ...COMPLETA,
          POLIZA_ESTADO_POR_REGISTRAR_ACTA_ID: undefined,
          POLIZA_ESTADO_RECHAZADA_ID: '',
        }),
      ),
    );
    expect(mensaje).toContain('POLIZA_ESTADO_POR_REGISTRAR_ACTA_ID');
    expect(mensaje).toContain('POLIZA_ESTADO_RECHAZADA_ID');
    expect(mensaje).not.toContain('POLIZA_ESTADO_EN_REVISION_JEFE_ID');
  });

  it('la variable anterior de DEVUELTA ya no se usa', () => {
    const mensaje = error500(() =>
      leerIdsEstadoPoliza(
        config({
          ...COMPLETA,
          POLIZA_ESTADO_RECHAZADA_ID: undefined,
          POLIZA_ESTADO_DEVUELTA_ID: '90006',
        }),
      ),
    );
    expect(mensaje).toContain('POLIZA_ESTADO_RECHAZADA_ID');
  });

  it.each(['0', '-5', 'abc', '12.5', '0x10'])(
    '500 si el id no es entero positivo (%s)',
    (valor) => {
      const mensaje = error500(() =>
        leerIdsEstadoPoliza(
          config({ ...COMPLETA, POLIZA_ESTADO_EN_REVISION_JEFE_ID: valor }),
        ),
      );
      expect(mensaje).toContain('POLIZA_ESTADO_EN_REVISION_JEFE_ID');
    },
  );

  it('500 si dos estados comparten id', () => {
    const mensaje = error500(() =>
      leerIdsEstadoPoliza(
        config({ ...COMPLETA, POLIZA_ESTADO_RECHAZADA_ID: '90001' }),
      ),
    );
    expect(mensaje).toContain('POLIZA_ESTADO_ACTA_REGISTRADA_ID');
    expect(mensaje).toContain('POLIZA_ESTADO_RECHAZADA_ID');
  });

  it('500 si falta el tipo de documento del acta', () => {
    const mensaje = error500(() => leerTipoDocumentoActaPoliza(config({})));
    expect(mensaje).toContain('POLIZA_TIPO_DOCUMENTO_ACTA_ID');
  });

  it('sin el rol del supervisor su paso está deshabilitado: 403, no 500', () => {
    expect(
      leerRolSupervisorPoliza(config({ POLIZA_ROL_SUPERVISOR: '  ' })),
    ).toBeNull();
    let error: unknown;
    try {
      exigirRolSupervisorPoliza(config({}));
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(403);
    expect((error as HttpException).getResponse()).toEqual({
      Success: false,
      Status: 403,
      Message: 'La revisión del supervisor aún no está habilitada',
      Data: null,
    });
    expect(
      exigirRolSupervisorPoliza(
        config({ POLIZA_ROL_SUPERVISOR: 'SUPERVISOR' }),
      ),
    ).toBe('SUPERVISOR');
  });
});
