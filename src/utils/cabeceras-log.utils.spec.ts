import { describirCabeceras } from './cabeceras-log.utils';

describe('describirCabeceras', () => {
  const token = 'abcdefghijKLMNOPQRSTUVWXYZ0123456789';

  it('lista los nombres de todas las cabeceras sin mostrar los valores de las demás', () => {
    const texto = describirCabeceras({
      host: 'mid.test',
      cookie: 'sesion=secreta',
      'content-type': 'application/json',
    });

    expect(texto).toBe('cabeceras: host, cookie, content-type');
  });

  it('muestra el esquema y solo los primeros 10 caracteres de authorization', () => {
    const texto = describirCabeceras({ authorization: `Bearer ${token}` });

    expect(texto).toBe(
      'cabeceras: authorization | authorization=Bearer abcdefghij...',
    );
    expect(texto).not.toContain(token.slice(0, 11));
  });

  it('muestra el extracto de las cabeceras de WSO2, con o sin esquema', () => {
    const texto = describirCabeceras({
      'x-jwt-assertion': token,
      'x-wso2-usuario': [token, 'otro'],
    });

    expect(texto).toContain('x-jwt-assertion=sin esquema abcdefghij...');
    expect(texto).toContain('x-wso2-usuario=sin esquema abcdefghij...');
    expect(texto).not.toContain(token.slice(0, 11));
  });

  it.each([
    ['Bearer corto12', 'Bearer cor...'],
    ['corto12', 'sin esquema cor...'],
    [`${token} Bearer`, 'sin esquema abcdefghij...'],
    ['', 'sin esquema ...'],
  ])('nunca muestra el valor completo: %s', (valor, esperado) => {
    expect(describirCabeceras({ authorization: valor })).toBe(
      `cabeceras: authorization | authorization=${esperado}`,
    );
  });

  it('tolera que no lleguen cabeceras', () => {
    expect(describirCabeceras(undefined)).toBe('cabeceras: ');
  });
});
