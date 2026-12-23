import { HttpStatus, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nock from 'nock';
import { ejecutarConContexto } from '../contexto-solicitud/contexto-solicitud';
import { CargueMasivoMidService } from './cargue-masivo-mid.service';
import { GestionContractualCrudService } from './gestion-contractual-crud.service';
import { OikosService } from './oikos.service';
import { OrdenadorSupervisorMidService } from './ordenador-supervisor-mid.service';
import { ParametrosCrudService } from './parametros-crud.service';
import { ProveedoresMidService } from './proveedores-mid.service';
import {
  NoAutorizadoException,
  esNoAutorizado,
  validarRespuestaAutenticada,
} from './respuesta-servicio';
import { TercerosCrudService } from './terceros-crud.service';

// Reenvío del Authorization de la petición en curso (#439). Tokens ficticios.
const TOKEN_A = 'Bearer ficticio-a';
const TOKEN_B = 'Bearer ficticio-b';
const CRUD = 'http://crud.test';

const config = {
  get: (clave: string) =>
    ({
      GESTION_CONTRACTUAL_CRUD_SERVICE: CRUD,
      PARAMETROS_CRUD_SERVICE: 'http://parametros.test',
      TERCEROS_CRUD_SERVICE: 'http://terceros.test',
      PROVEEDORES_MID_SERVICE: 'http://proveedores.test',
      ORDENADOR_SUPERVISOR_MID_SERVICE: 'http://ordenador.test',
      CARGUE_MASIVO_MID_SERVERLESS: 'http://cargue.test',
      'oikos.espaciosFisicosEndpoint': 'http://oikos.test',
    })[clave],
} as unknown as ConfigService;

const crudSinEspera = () =>
  Object.assign(new GestionContractualCrudService(config), {
    esperaReintentoMs: 0,
  });

const conToken = <T>(token: string | undefined, fn: () => Promise<T>) =>
  ejecutarConContexto({ authorization: token }, fn);

describe('Reenvío del token en la capa de servicios (#439)', () => {
  beforeAll(() => nock.disableNetConnect());
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
  });
  afterAll(() => nock.enableNetConnect());

  describe('gestion_contractual_crud (marcado con reenviaToken)', () => {
    it('reenvía el Authorization de la petición en curso', async () => {
      const crud = nock(CRUD, { reqheaders: { authorization: TOKEN_A } })
        .get('/v1/contratos-generales/5')
        .reply(200, { Success: true, Data: { id: 5 } });

      const respuesta = await conToken(TOKEN_A, () =>
        crudSinEspera().get('contratos-generales/5'),
      );

      expect(respuesta.status).toBe(200);
      expect(crud.isDone()).toBe(true);
    });

    it.each(['post', 'put', 'delete'] as const)(
      'también en %s',
      async (metodo) => {
        const crud = nock(CRUD, { reqheaders: { authorization: TOKEN_A } })
          .intercept('/v1/recurso/1', metodo.toUpperCase())
          .reply(200, { Success: true });
        const servicio = crudSinEspera();

        await conToken(TOKEN_A, () =>
          metodo === 'delete'
            ? servicio.delete('recurso/1')
            : servicio[metodo]('recurso/1', { a: 1 }),
        );

        expect(crud.isDone()).toBe(true);
      },
    );

    it('sin token en la petición no agrega Authorization (todo sigue como hoy)', async () => {
      const crud = nock(CRUD, { badheaders: ['authorization'] })
        .get('/v1/contratos-generales/5')
        .reply(200, { Success: true });

      await conToken(undefined, () =>
        crudSinEspera().get('contratos-generales/5'),
      );
      // Fuera de una petición (arranque, pruebas) tampoco.
      nock(CRUD, { badheaders: ['authorization'] })
        .get('/v1/contratos-generales/6')
        .reply(200, { Success: true });
      await crudSinEspera().get('contratos-generales/6');

      expect(crud.isDone()).toBe(true);
      expect(nock.isDone()).toBe(true);
    });

    it.each(['Authorization', 'authorization', 'AUTHORIZATION'])(
      'un %s explícito tiene prioridad y no se duplica',
      async (nombre) => {
        let recibidos: string | string[] | undefined;
        nock(CRUD)
          .get('/v1/recurso')
          .reply(function () {
            recibidos = this.req.headers.authorization;
            return [200, { Success: true }];
          });

        await conToken(TOKEN_A, () =>
          crudSinEspera().get('recurso', {
            headers: { [nombre]: 'Bearer explicito' },
          }),
        );

        expect(recibidos).toBe('Bearer explicito');
      },
    );

    it('conserva las demás cabeceras explícitas', async () => {
      const crud = nock(CRUD, {
        reqheaders: { authorization: TOKEN_A, 'x-otra': 'valor' },
      })
        .get('/v1/recurso')
        .reply(200, { Success: true });

      await conToken(TOKEN_A, () =>
        crudSinEspera().get('recurso', { headers: { 'x-otra': 'valor' } }),
      );

      expect(crud.isDone()).toBe(true);
    });

    it('los reintentos de un GET conservan el token', async () => {
      const vistos: unknown[] = [];
      nock(CRUD)
        .get('/v1/recurso')
        .times(2)
        .reply(function () {
          vistos.push(this.req.headers.authorization);
          return [503, { Success: false }];
        })
        .get('/v1/recurso')
        .reply(function () {
          vistos.push(this.req.headers.authorization);
          return [200, { Success: true }];
        });

      const respuesta = await conToken(TOKEN_A, () =>
        crudSinEspera().get('recurso', { reintentos: true }),
      );

      expect(respuesta.status).toBe(200);
      expect(vistos).toEqual([TOKEN_A, TOKEN_A, TOKEN_A]);
    });

    it('llamadas en paralelo dentro de la misma petición conservan el token', async () => {
      const vistos: unknown[] = [];
      nock(CRUD)
        .get(/\/v1\/recurso\/\d/)
        .times(3)
        .delay(5)
        .reply(function () {
          vistos.push(this.req.headers.authorization);
          return [200, { Success: true }];
        });

      await conToken(TOKEN_A, () => {
        const servicio = crudSinEspera();
        return Promise.all(
          [1, 2, 3].map((id) => servicio.get(`recurso/${id}`)),
        );
      });

      expect(vistos).toEqual([TOKEN_A, TOKEN_A, TOKEN_A]);
    });

    it('dos peticiones simultáneas con tokens distintos no se mezclan', async () => {
      const porRecurso: Record<string, unknown> = {};
      nock(CRUD)
        .get(/\/v1\/recurso\/[ab]/)
        .times(2)
        .delay(10)
        .reply(function (uri) {
          porRecurso[uri.slice(-1)] = this.req.headers.authorization;
          return [200, { Success: true }];
        });
      const servicio = crudSinEspera();

      await Promise.all([
        conToken(TOKEN_A, async () => {
          await new Promise((r) => setTimeout(r, 5));
          return servicio.get('recurso/a');
        }),
        conToken(TOKEN_B, () => servicio.get('recurso/b')),
      ]);

      expect(porRecurso).toEqual({ a: TOKEN_A, b: TOKEN_B });
    });
  });

  describe('servicios sin marcar: no reciben el token', () => {
    it.each([
      [
        'parámetros',
        () => new ParametrosCrudService(config),
        'http://parametros.test',
        '/v1/recurso',
      ],
      [
        'terceros',
        () => new TercerosCrudService(config),
        'http://terceros.test',
        '/v1/recurso',
      ],
      [
        'proveedores',
        () => new ProveedoresMidService(config),
        'http://proveedores.test',
        /\/recurso$/,
      ],
      [
        'ordenadores',
        () => new OrdenadorSupervisorMidService(config),
        'http://ordenador.test',
        /\/recurso$/,
      ],
      [
        'oikos',
        () => new OikosService(config),
        'http://oikos.test',
        /\/recurso$/,
      ],
    ] as const)('%s', async (_nombre, crear, host, ruta) => {
      const servicio = crear() as any;
      const simulado = nock(host, { badheaders: ['authorization'] })
        .get(ruta as any)
        .reply(200, { Success: true });

      await conToken(TOKEN_A, () => servicio.get('recurso'));

      expect(simulado.isDone()).toBe(true);
    });

    it('cargue masivo (serverless)', async () => {
      const serverless = nock('http://cargue.test', {
        badheaders: ['authorization'],
      })
        .post('/registro-datos-archivo')
        .reply(201, { Success: true });

      await conToken(TOKEN_A, () =>
        new CargueMasivoMidService(config).post('registro-datos-archivo', {}),
      );

      expect(serverless.isDone()).toBe(true);
    });
  });

  describe('401 del CRUD', () => {
    const cuerpoCrud401 = {
      Data: null,
      Message: 'unauthorized',
      Status: '401',
      Success: false,
    };

    it('validarRespuestaAutenticada lo convierte en NoAutorizadoException con el formato del MID', async () => {
      nock(CRUD).get('/v1/recurso').reply(401, cuerpoCrud401);

      const respuesta = await conToken(TOKEN_A, () =>
        crudSinEspera().get('recurso'),
      );

      let error: unknown;
      try {
        validarRespuestaAutenticada(respuesta);
      } catch (e) {
        error = e;
      }
      expect(esNoAutorizado(error)).toBe(true);
      const excepcion = error as NoAutorizadoException;
      expect(excepcion.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
      expect(excepcion.getResponse()).toEqual({
        Success: false,
        Status: 401,
        Message: 'La solicitud no está autorizada en gestion_contractual_crud',
        Data: null,
      });
    });

    it('los demás errores siguen como ErrorServicio', () => {
      expect(() =>
        validarRespuestaAutenticada({ status: 500, data: null, error: 'x' }),
      ).toThrow(
        expect.objectContaining({ name: 'ErrorServicio', status: 500 }),
      );
      expect(
        validarRespuestaAutenticada({
          status: 200,
          data: { a: 1 },
          error: null,
        }),
      ).toEqual({ a: 1 });
    });

    it('el token no aparece en la respuesta, en el error ni en los logs', async () => {
      const logs: string[] = [];
      jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation((...args: unknown[]) => {
          logs.push(args.map(String).join(' '));
        });
      nock(CRUD).get('/v1/recurso').reply(401, cuerpoCrud401);

      const respuesta = await conToken(TOKEN_A, () =>
        crudSinEspera().get('recurso'),
      );
      let error: any;
      try {
        validarRespuestaAutenticada(respuesta);
      } catch (e) {
        error = e;
      }

      const todo = JSON.stringify([
        respuesta,
        error?.getResponse(),
        error?.message,
        logs,
      ]);
      expect(logs.length).toBeGreaterThan(0);
      expect(todo).not.toContain('ficticio-a');
    });
  });
});
