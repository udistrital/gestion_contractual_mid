import {
  authorizationDeLaSolicitud,
  ejecutarConContexto,
  leerAuthorization,
} from './contexto-solicitud';
import { ContextoSolicitudMiddleware } from './contexto-solicitud.middleware';

// Tokens ficticios: no son credenciales reales.
const TOKEN_A = 'Bearer ficticio-a';
const TOKEN_B = 'Bearer ficticio-b';

const esperar = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe('Contexto de la solicitud (#439)', () => {
  describe('leerAuthorization', () => {
    it.each([
      [{ authorization: TOKEN_A }, TOKEN_A],
      [{ authorization: `  ${TOKEN_A}  ` }, TOKEN_A],
      [{ authorization: [TOKEN_A, TOKEN_B] as any }, TOKEN_A],
      [{ authorization: '' }, undefined],
      [{ authorization: '   ' }, undefined],
      [{}, undefined],
      [undefined, undefined],
    ])('%p → %p', (headers, esperado) => {
      expect(leerAuthorization(headers as any)).toBe(esperado);
    });
  });

  it('fuera de una petición no hay Authorization', () => {
    expect(authorizationDeLaSolicitud()).toBeUndefined();
  });

  it('el contexto se conserva tras await, Promise.all y temporizadores', async () => {
    await ejecutarConContexto({ authorization: TOKEN_A }, async () => {
      await esperar(5);
      expect(authorizationDeLaSolicitud()).toBe(TOKEN_A);
      const leidos = await Promise.all(
        [3, 1, 2].map(async (ms) => {
          await esperar(ms);
          return authorizationDeLaSolicitud();
        }),
      );
      expect(leidos).toEqual([TOKEN_A, TOKEN_A, TOKEN_A]);
    });
    expect(authorizationDeLaSolicitud()).toBeUndefined();
  });

  it('dos peticiones simultáneas no mezclan sus tokens', async () => {
    const leer = (token: string | undefined, ms: number) =>
      ejecutarConContexto({ authorization: token }, async () => {
        const inicio = authorizationDeLaSolicitud();
        await esperar(ms);
        return [inicio, authorizationDeLaSolicitud()];
      });

    const [a, b, sinToken] = await Promise.all([
      leer(TOKEN_A, 15),
      leer(TOKEN_B, 1),
      leer(undefined, 8),
    ]);

    expect(a).toEqual([TOKEN_A, TOKEN_A]);
    expect(b).toEqual([TOKEN_B, TOKEN_B]);
    expect(sinToken).toEqual([undefined, undefined]);
  });

  it('un cambio en el objeto de entrada no altera el contexto en curso', () => {
    const entrada = { authorization: TOKEN_A };
    ejecutarConContexto(entrada, () => {
      entrada.authorization = TOKEN_B;
      expect(authorizationDeLaSolicitud()).toBe(TOKEN_A);
    });
  });

  describe('ContextoSolicitudMiddleware', () => {
    const middleware = new ContextoSolicitudMiddleware();

    it('deja el Authorization de la petición disponible en el resto de la cadena', async () => {
      const visto = await new Promise<string | undefined>((resolve) => {
        middleware.use(
          { headers: { authorization: TOKEN_A } } as any,
          {} as any,
          () => {
            setTimeout(() => resolve(authorizationDeLaSolicitud()), 1);
          },
        );
      });
      expect(visto).toBe(TOKEN_A);
    });

    it('sin Authorization sigue la cadena sin token y sin rechazar', () => {
      const next = jest.fn(() => authorizationDeLaSolicitud());
      middleware.use({ headers: {} } as any, {} as any, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(next.mock.results[0].value).toBeUndefined();
    });
  });
});
