import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  codigoEstadoPoliza,
  leerIdsEstadoPoliza,
  leerTipoDocumentoActaPoliza,
} from './configuracion-estados-poliza';

// Ids ficticios: los estados aún no existen en Parámetros.
const COMPLETA = {
  POLIZA_ESTADO_REGISTRADA_ID: '90001',
  POLIZA_ESTADO_EN_REVISION_JEFE_ID: '90002',
  POLIZA_ESTADO_DEVUELTA_ID: '90003',
  POLIZA_TIPO_DOCUMENTO_ACTA_ID: '90010',
};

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

describe('Configuración de los estados de la póliza (#447)', () => {
  it('lee los ids de las variables de entorno', () => {
    const ids = leerIdsEstadoPoliza(config(COMPLETA));
    expect(ids).toEqual({
      REGISTRADA: 90001,
      EN_REVISION_JEFE: 90002,
      DEVUELTA: 90003,
    });
    expect(codigoEstadoPoliza(ids, 90002)).toBe('EN_REVISION_JEFE');
    expect(codigoEstadoPoliza(ids, 6817)).toBeNull();
    expect(leerTipoDocumentoActaPoliza(config(COMPLETA))).toBe(90010);
  });

  it('500 con el nombre de cada variable que falta', () => {
    const mensaje = error500(() =>
      leerIdsEstadoPoliza(
        config({
          ...COMPLETA,
          POLIZA_ESTADO_REGISTRADA_ID: undefined,
          POLIZA_ESTADO_DEVUELTA_ID: '',
        }),
      ),
    );
    expect(mensaje).toContain('POLIZA_ESTADO_REGISTRADA_ID');
    expect(mensaje).toContain('POLIZA_ESTADO_DEVUELTA_ID');
    expect(mensaje).not.toContain('POLIZA_ESTADO_EN_REVISION_JEFE_ID');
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
        config({ ...COMPLETA, POLIZA_ESTADO_DEVUELTA_ID: '90001' }),
      ),
    );
    expect(mensaje).toContain('POLIZA_ESTADO_REGISTRADA_ID');
    expect(mensaje).toContain('POLIZA_ESTADO_DEVUELTA_ID');
  });

  it('500 si falta el tipo de documento del acta', () => {
    const mensaje = error500(() => leerTipoDocumentoActaPoliza(config({})));
    expect(mensaje).toContain('POLIZA_TIPO_DOCUMENTO_ACTA_ID');
  });
});
