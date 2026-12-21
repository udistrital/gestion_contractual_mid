import { ConfigService } from '@nestjs/config';
import axios, { AxiosError } from 'axios';
import nock from 'nock';
import { CargueMasivoMidService } from './cargue-masivo-mid.service';
import { GestionContractualCrudService } from './gestion-contractual-crud.service';
import { OikosService } from './oikos.service';
import { OrdenadorSupervisorMidService } from './ordenador-supervisor-mid.service';
import { ParametrosCrudService } from './parametros-crud.service';
import { ProveedoresMidService } from './proveedores-mid.service';
import { ErrorServicio, validarRespuesta } from './respuesta-servicio';
import { TercerosCrudService } from './terceros-crud.service';

// Pruebas funcionales de la capa de servicios contra servicios simulados con
// nock: URL final (base + versión + endpoint), params, headers, payload y la
// salida { status, data, error }.

const configCon = (valores: Record<string, string | undefined>) =>
  ({ get: (clave: string) => valores[clave] }) as unknown as ConfigService;

// Sin espera entre reintentos para que las pruebas no tarden.
const sinEspera = <T>(servicio: T): T =>
  Object.assign(servicio, { esperaReintentoMs: 0 });

describe('Capa de servicios (ServicioHttpBase)', () => {
  beforeAll(() => nock.disableNetConnect());
  afterEach(() => nock.cleanAll());
  afterAll(() => nock.enableNetConnect());

  describe('URL por servicio, con y sin versión en la variable', () => {
    // Servicios que requieren v1: se agrega solo si la variable no la trae.
    it.each([
      [
        GestionContractualCrudService,
        'GESTION_CONTRACTUAL_CRUD_SERVICE',
        'http://crud.test',
      ],
      [
        GestionContractualCrudService,
        'GESTION_CONTRACTUAL_CRUD_SERVICE',
        'http://crud.test/',
      ],
      [
        GestionContractualCrudService,
        'GESTION_CONTRACTUAL_CRUD_SERVICE',
        'http://crud.test/v1',
      ],
      [
        GestionContractualCrudService,
        'GESTION_CONTRACTUAL_CRUD_SERVICE',
        'http://crud.test/v1/',
      ],
      [ParametrosCrudService, 'PARAMETROS_CRUD_SERVICE', 'http://crud.test'],
      [
        ParametrosCrudService,
        'PARAMETROS_CRUD_SERVICE',
        'http://crud.test/v1/',
      ],
      [TercerosCrudService, 'TERCEROS_CRUD_SERVICE', 'http://crud.test/'],
      [TercerosCrudService, 'TERCEROS_CRUD_SERVICE', 'http://crud.test/v1'],
    ] as const)(
      '%p con %s=%p consulta /v1/recurso',
      async (Servicio, variable, base) => {
        const crud = nock('http://crud.test')
          .get('/v1/recurso/1')
          .reply(200, { Success: true, Data: { id: 1 } });
        const servicio = new Servicio(configCon({ [variable]: base }));

        await expect(servicio.get('recurso/1')).resolves.toEqual({
          status: 200,
          data: { Success: true, Data: { id: 1 } },
          error: null,
        });
        expect(crud.isDone()).toBe(true);
      },
    );

    // Servicios sin versión (la base se usa tal cual), proveedores con v1 y Oikos con v2.
    it.each([
      [
        OrdenadorSupervisorMidService,
        'ORDENADOR_SUPERVISOR_MID_SERVICE',
        'http://mid.test',
        '/v1/contratistas',
      ],
      [
        OrdenadorSupervisorMidService,
        'ORDENADOR_SUPERVISOR_MID_SERVICE',
        'http://mid.test/',
        '/v1/contratistas',
      ],
      [
        ProveedoresMidService,
        'PROVEEDORES_MID_SERVICE',
        'http://mid.test',
        '/v1/contratistas',
      ],
      [
        ProveedoresMidService,
        'PROVEEDORES_MID_SERVICE',
        'http://mid.test/v1/',
        '/v1/contratistas',
      ],
      // Oikos usa v2: se agrega si la variable no la trae.
      [
        OikosService,
        'oikos.espaciosFisicosEndpoint',
        'http://mid.test',
        '/v2/contratistas',
      ],
      [
        OikosService,
        'oikos.espaciosFisicosEndpoint',
        'http://mid.test/v2/',
        '/v2/contratistas',
      ],
    ] as const)(
      '%p con %s=%p consulta %p',
      async (Servicio, variable, base, ruta) => {
        const mid = nock('http://mid.test')
          .get(ruta)
          .query({ id: '123' })
          .reply(200, { Data: 'ok' });
        const servicio = new Servicio(configCon({ [variable]: base }));

        await expect(servicio.get('contratistas?id=123')).resolves.toEqual({
          status: 200,
          data: { Data: 'ok' },
          error: null,
        });
        expect(mid.isDone()).toBe(true);
      },
    );

    it('urlBase entrega la base del CRUD con versión para el cargue masivo', () => {
      const crud = new GestionContractualCrudService(
        configCon({ GESTION_CONTRACTUAL_CRUD_SERVICE: 'http://crud.test' }),
      );
      expect(crud.urlBase()).toBe('http://crud.test/v1/');
    });
  });

  describe('petición y respuesta', () => {
    let crud: GestionContractualCrudService;

    beforeEach(() => {
      crud = sinEspera(
        new GestionContractualCrudService(
          configCon({ GESTION_CONTRACTUAL_CRUD_SERVICE: 'http://crud.test/' }),
        ),
      );
    });

    it('envía query params, headers y payload', async () => {
      const servicio = nock('http://crud.test', {
        reqheaders: { authorization: 'Bearer token' },
      })
        .post('/v1/polizas', { contrato_general_id: { id: 1 } })
        .query({ query: 'activo:true', limit: '0' })
        .reply(201, { Success: true, Status: '201', Data: { id: 9 } });

      const respuesta = await crud.post(
        'polizas',
        { contrato_general_id: { id: 1 } },
        {
          params: { query: 'activo:true', limit: 0 },
          headers: { Authorization: 'Bearer token' },
        },
      );

      expect(respuesta).toEqual({
        status: 201,
        data: { Success: true, Status: '201', Data: { id: 9 } },
        error: null,
      });
      expect(servicio.isDone()).toBe(true);
    });

    it.each(['put', 'delete'] as const)('soporta %s', async (metodo) => {
      nock('http://crud.test')
        .intercept('/v1/polizas/3', metodo.toUpperCase())
        .reply(200, { Success: true });

      const respuesta =
        metodo === 'put'
          ? await crud.put('polizas/3', { activo: false })
          : await crud.delete('polizas/3');

      expect(respuesta).toEqual({
        status: 200,
        data: { Success: true },
        error: null,
      });
    });

    it('un rechazo HTTP no lanza: devuelve el status entero, el cuerpo y un mensaje neutro', async () => {
      const cuerpo = { Success: false, Status: '404', Message: 'No existe' };
      nock('http://crud.test').get('/v1/polizas/99').reply(404, cuerpo);

      const respuesta = await crud.get('polizas/99');

      expect(respuesta).toEqual({
        status: 404,
        data: cuerpo,
        error: 'No fue posible conectar con el servicio de gestión contractual',
      });
      expect(() => validarRespuesta(respuesta)).toThrow(ErrorServicio);
    });

    it('sin respuesta devuelve 502, data null y un mensaje que no expone el host', async () => {
      nock('http://crud.test')
        .get('/v1/polizas')
        .replyWithError('connect ECONNREFUSED crud.test:80');

      const respuesta = await crud.get('polizas');

      expect(respuesta).toEqual({
        status: 502,
        data: null,
        error: 'No fue posible conectar con el servicio de gestión contractual',
      });
    });

    it('si vence el tiempo de espera devuelve 504, data null y el mensaje de conexión', async () => {
      nock('http://crud.test').get('/v1/polizas').delay(200).reply(200, {});
      // Timeout corto para que la prueba no espere los 5000 ms del servicio.
      Object.assign(crud, {
        configuracion: { ...(crud as any).configuracion, timeout: 50 },
      });

      await expect(crud.get('polizas')).resolves.toEqual({
        status: 504,
        data: null,
        error: 'No fue posible conectar con el servicio de gestión contractual',
      });
    });

    it('con reintentos repite ante un 5xx y entrega la respuesta exitosa', async () => {
      nock('http://crud.test')
        .get('/v1/polizas')
        .reply(503, {})
        .get('/v1/polizas')
        .reply(200, { Data: [] });

      await expect(crud.get('polizas', { reintentos: true })).resolves.toEqual({
        status: 200,
        data: { Data: [] },
        error: null,
      });
    });

    it('sin reintentos no repite la petición', async () => {
      const servicio = nock('http://crud.test')
        .post('/v1/polizas')
        .reply(500, { Status: '500' });

      const respuesta = await crud.post('polizas', {});

      expect(respuesta.status).toBe(500);
      expect(respuesta.data).toEqual({ Status: '500' });
      expect(servicio.isDone()).toBe(true);
    });

    it('con reintentos no repite un POST ante un 5xx', async () => {
      const servicio = nock('http://crud.test')
        .post('/v1/polizas')
        .reply(503, {})
        .post('/v1/polizas')
        .reply(200, {});

      const respuesta = await crud.post('polizas', {}, { reintentos: true });

      expect(respuesta.status).toBe(503);
      // La segunda respuesta queda sin usar: no hubo reintento.
      expect(servicio.pendingMocks()).toHaveLength(1);
    });

    it('con reintentos no repite una petición cancelada', async () => {
      const request = jest
        .spyOn(axios, 'request')
        .mockRejectedValue(new AxiosError('canceled', AxiosError.ERR_CANCELED));
      try {
        const respuesta = await crud.get('polizas', { reintentos: true });

        expect(respuesta.status).toBe(502);
        expect(request).toHaveBeenCalledTimes(1);
      } finally {
        request.mockRestore();
      }
    });
  });

  describe('configuración de la variable', () => {
    it('sin variable responde 500 sin hacer la petición', async () => {
      const terceros = new TercerosCrudService(configCon({}));

      await expect(terceros.get('tercero/1')).resolves.toEqual({
        status: 500,
        data: null,
        error: 'El servicio de terceros no está configurado correctamente',
      });
    });

    it.each([
      [GestionContractualCrudService, 'GESTION_CONTRACTUAL_CRUD_SERVICE'],
      [ParametrosCrudService, 'PARAMETROS_CRUD_SERVICE'],
      [OrdenadorSupervisorMidService, 'ORDENADOR_SUPERVISOR_MID_SERVICE'],
    ] as const)(
      '%p sin %s no se crea, así el MID no arranca',
      (Servicio, variable) => {
        expect(() => new Servicio(configCon({}))).toThrow(
          `Configuración faltante para ${variable}`,
        );
      },
    );

    it('la variable con otra versión se usa tal cual', async () => {
      const crud = nock('http://crud.test').get('/v2/parametro').reply(200, {});
      const parametros = new ParametrosCrudService(
        configCon({ PARAMETROS_CRUD_SERVICE: 'http://crud.test/v2/' }),
      );

      await expect(parametros.get('parametro')).resolves.toMatchObject({
        status: 200,
      });
      expect(crud.isDone()).toBe(true);
    });

    it('el serverless de cargue masivo recibe el POST en su ruta', async () => {
      const serverless = nock('http://serverless.test')
        .post('/registro-datos-archivo', { base64data: 'x' })
        .reply(200, { ok: true });
      const cargue = new CargueMasivoMidService(
        configCon({ CARGUE_MASIVO_MID_SERVERLESS: 'http://serverless.test/' }),
      );

      await expect(
        cargue.post('registro-datos-archivo', { base64data: 'x' }),
      ).resolves.toEqual({ status: 200, data: { ok: true }, error: null });
      expect(serverless.isDone()).toBe(true);
    });
  });

  describe('ErrorServicio y validarRespuesta', () => {
    it('validarRespuesta entrega data de una respuesta sin error', () => {
      expect(validarRespuesta({ status: 204, data: null, error: null })).toBe(
        null,
      );
    });

    it('ErrorServicio conserva status, data y el mensaje neutro', () => {
      const error = (() => {
        try {
          validarRespuesta({ status: 404, data: { Message: 'x' }, error: 'e' });
        } catch (e) {
          return e as ErrorServicio;
        }
      })();
      expect(error).toBeInstanceOf(ErrorServicio);
      expect(error.status).toBe(404);
      expect(error.data).toEqual({ Message: 'x' });
      expect(error.message).toBe('e');
      expect(error.respondio).toBe(true);
    });

    it('sin respuesta del servicio, respondio es false', () => {
      expect(
        new ErrorServicio({ status: 502, data: null, error: 'sin conexión' })
          .respondio,
      ).toBe(false);
    });
  });
});
