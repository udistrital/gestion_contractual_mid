import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import nock from 'nock';
import request from 'supertest';
import { AppModule } from './../src/app.module';
import { ejecutarConContexto } from './../src/contexto-solicitud/contexto-solicitud';
import { ContratoGeneralService } from './../src/contrato-general/contrato-general.service';
import {
  NoAutorizadoException,
  esNoAutorizado,
} from './../src/services/respuesta-servicio';

// #439: e2e con el AppModule real (incluye el middleware del contexto) y los
// servicios externos simulados con nock. Tokens ficticios.
const CRUD = 'http://crud.test';
const PARAMETROS = 'http://parametros.test';
const TOKEN_A = 'Bearer ficticio-a';
const TOKEN_B = 'Bearer ficticio-b';

const ENTORNO = {
  GESTION_CONTRACTUAL_CRUD_SERVICE: CRUD,
  PARAMETROS_CRUD_SERVICE: PARAMETROS,
  TERCEROS_CRUD_SERVICE: 'http://terceros.test',
  PROVEEDORES_MID_SERVICE: 'http://proveedores.test',
  ORDENADOR_SUPERVISOR_MID_SERVICE: 'http://ordenador.test',
  CARGUE_MASIVO_MID_SERVERLESS: 'http://cargue.test',
  OIKOS_ESPACIOS_FISICOS_SERVICE: 'http://oikos.test',
  WSO2_OAUTH_SERVICE: 'http://wso2.test/oauth2',
  AUTENTICACION_MID_SERVICE: 'http://autenticacion.test',
};

// Cuerpo de un 401 del CRUD Beego (customerror).
const CRUD_401 = {
  Data: null,
  Message: 'unauthorized',
  Status: '401',
  Success: false,
};

const MID_401 = {
  Success: false,
  Status: 401,
  Message: 'La solicitud no está autorizada en gestion_contractual_crud',
  Data: null,
};

// Parámetros responde vacío: lo que importa es lo que haga el CRUD.
const parametrosVacios = () =>
  nock(PARAMETROS)
    .persist()
    .get(/.*/)
    .reply(200, { Success: true, Status: '200', Data: [] });

// El listado identifica al usuario antes de consultar el CRUD.
const sesionDeAbogado = () => {
  nock('http://wso2.test')
    .get('/oauth2/userinfo')
    .reply(200, { email: 'abogado@udistrital.edu.co' });
  nock('http://autenticacion.test')
    .post('/v1/token/userRol')
    .reply(200, { role: ['ABOGADO_CONTRATACION_RECTOR'] });
};

describe('#439: reenvío del token y 401 del CRUD (e2e con nock)', () => {
  let app: INestApplication;
  const entornoPrevio = { ...process.env };

  beforeAll(async () => {
    Object.assign(process.env, ENTORNO);
    nock.disableNetConnect();
    nock.enableNetConnect('127.0.0.1');
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterEach(() => nock.cleanAll());

  afterAll(async () => {
    await app.close();
    nock.enableNetConnect();
    process.env = entornoPrevio;
  });

  describe('reenvío por el middleware global', () => {
    it('GET /contratos-generales/5 con token: el CRUD lo recibe', async () => {
      parametrosVacios();
      const crud = nock(CRUD, { reqheaders: { authorization: TOKEN_A } })
        .get('/v1/contratos-generales/5')
        .reply(200, { Success: true, Data: { id: 5 } });

      await request(app.getHttpServer())
        .get('/contratos-generales/5')
        .set('Authorization', TOKEN_A)
        .expect(200);

      expect(crud.isDone()).toBe(true);
    });

    it('sin token: el CRUD no recibe Authorization y la respuesta es la de hoy', async () => {
      parametrosVacios();
      const crud = nock(CRUD, { badheaders: ['authorization'] })
        .get('/v1/contratos-generales/5')
        .reply(200, { Success: true, Data: { id: 5 } });

      await request(app.getHttpServer())
        .get('/contratos-generales/5')
        .expect(200);

      expect(crud.isDone()).toBe(true);
    });

    it('parámetros (sin marcar) no recibe el token', async () => {
      const parametros = nock(PARAMETROS, { badheaders: ['authorization'] })
        .persist()
        .get(/.*/)
        .reply(200, { Success: true, Status: '200', Data: [] });
      nock(CRUD)
        .get('/v1/contratos-generales/5')
        .reply(200, {
          Success: true,
          Data: { id: 5 },
        });

      await request(app.getHttpServer())
        .get('/contratos-generales/5')
        .set('Authorization', TOKEN_A)
        .expect(200);

      expect(parametros.isDone()).toBe(true);
    });

    it('dos peticiones HTTP simultáneas con tokens distintos no se mezclan', async () => {
      parametrosVacios();
      const vistos: Record<string, unknown> = {};
      nock(CRUD)
        .get(/\/v1\/contratos-generales\/(7|8)$/)
        .times(2)
        .delay(20)
        .reply(function (uri) {
          vistos[uri.slice(-1)] = this.req.headers.authorization;
          return [200, { Success: true, Data: { id: Number(uri.slice(-1)) } }];
        });

      await Promise.all([
        request(app.getHttpServer())
          .get('/contratos-generales/7')
          .set('Authorization', TOKEN_A)
          .expect(200),
        request(app.getHttpServer())
          .get('/contratos-generales/8')
          .set('Authorization', TOKEN_B)
          .expect(200),
      ]);

      expect(vistos).toEqual({ 7: TOKEN_A, 8: TOKEN_B });
    });
  });

  describe('un 401 del CRUD sale como 401 con el formato del MID', () => {
    // Todo lo que pida al CRUD responde 401.
    const crudRechaza = () =>
      nock(CRUD)
        .persist()
        .intercept(/.*/, 'GET')
        .reply(401, CRUD_401)
        .intercept(/.*/, 'POST')
        .reply(401, CRUD_401);

    it.each([
      [
        '#1 GET /contratos-generales/5',
        'get',
        '/contratos-generales/5',
        undefined,
      ],
      [
        '#2 GET /contratos-generales/ids/separados',
        'get',
        '/contratos-generales/ids/separados',
        undefined,
      ],
      ['#3 GET /contratos-generales', 'get', '/contratos-generales', undefined],
      [
        '#4 POST /contratos-generales/consecutivo',
        'post',
        '/contratos-generales/consecutivo',
        { unidad_ejecutora_id: 6818, vigencia_id: 7087 },
      ],
      [
        '#5 POST /contratos-generales/numero-contrato',
        'post',
        '/contratos-generales/numero-contrato',
        { unidad_ejecutora_id: 6818, vigencia_id: 7087, estado: 6774 },
      ],
      ['#7 GET /amparos-contratos/5', 'get', '/amparos-contratos/5', undefined],
      ['#8 GET /estados', 'get', '/estados', undefined],
      [
        '#9 GET /ordenadores/contrato/5',
        'get',
        '/ordenadores/contrato/5',
        undefined,
      ],
      [
        '#10 GET /supervisores/contrato/5',
        'get',
        '/supervisores/contrato/5',
        undefined,
      ],
      [
        '#11 POST /amparos-polizas (lote)',
        'post',
        '/amparos-polizas',
        [{ amparo_id: 1 }, { amparo_id: 2 }],
      ],
      [
        '#12 GET /variables-clausulas',
        'get',
        '/variables-clausulas?id=5&doc=123',
        undefined,
      ],
    ] as const)('%s', async (_caso, metodo, ruta, cuerpo) => {
      parametrosVacios();
      sesionDeAbogado();
      crudRechaza();

      const peticion = request(app.getHttpServer())
        [metodo](ruta)
        .set('Authorization', TOKEN_A);
      const respuesta = await (cuerpo
        ? peticion.send(cuerpo as any)
        : peticion);

      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toEqual(MID_401);
      expect(JSON.stringify(respuesta.body)).not.toContain('ficticio');
    });

    it('#6 POST /contratos-generales/estados a SUSCRITO: el conteo del número con 401 sale como 401', async () => {
      // La ruta completa exige sesión WSO2 y una transición válida; aquí se
      // ejerce el paso que asigna el número, que es el que cambia.
      nock(CRUD)
        .post('/v1/contratos-generales/conteo-numero-contrato')
        .reply(401, CRUD_401);
      const servicio = app.get(ContratoGeneralService);

      const error = await ejecutarConContexto({ authorization: TOKEN_A }, () =>
        (servicio as any)
          .asignarNumero({
            id: 5,
            unidad_ejecutora_id: 6818,
            vigencia_id: 7087,
          })
          .catch((e: unknown) => e),
      );

      expect(esNoAutorizado(error)).toBe(true);
      expect((error as NoAutorizadoException).getResponse()).toEqual(MID_401);
    });

    it('#11 POST /amparos-polizas: el lote se detiene en el primer 401', async () => {
      const crud = nock(CRUD)
        .post('/v1/amparos-polizas')
        .once()
        .reply(401, CRUD_401);

      await request(app.getHttpServer())
        .post('/amparos-polizas')
        .set('Authorization', TOKEN_A)
        .send([{ amparo_id: 1 }, { amparo_id: 2 }])
        .expect(401);

      expect(crud.isDone()).toBe(true);
      expect(nock.pendingMocks()).toEqual([]);
    });

    it('#11 POST /amparos-polizas: con uno ya creado, un 401 posterior sigue como antes (206)', async () => {
      nock(CRUD)
        .post('/v1/amparos-polizas')
        .reply(201, { Success: true, Status: 201, Data: { id: 1 } })
        .post('/v1/amparos-polizas')
        .reply(401, CRUD_401);

      const respuesta = await request(app.getHttpServer())
        .post('/amparos-polizas')
        .set('Authorization', TOKEN_A)
        .send([{ amparo_id: 1 }, { amparo_id: 2 }])
        .expect(201);

      expect(respuesta.body.Status).toBe(206);
      expect(respuesta.body.Data.creados).toHaveLength(1);
      expect(respuesta.body.Data.errores).toHaveLength(1);
    });

    it('#12 GET /variables-clausulas: un 401 en el CDP tampoco deja campos vacíos', async () => {
      parametrosVacios();
      nock('http://proveedores.test').persist().get(/.*/).reply(200, {
        Success: true,
        Data: {},
      });
      nock(CRUD)
        .get('/v1/contratos-generales/5')
        .reply(200, { Success: true, Data: { id: 5 } })
        .get('/v1/cdp/contrato/5')
        .reply(401, CRUD_401)
        .get('/v1/lugares-ejecucion/contrato/5')
        .optionally()
        .reply(200, { Success: true, Data: {} });

      const respuesta = await request(app.getHttpServer())
        .get('/variables-clausulas?id=5&doc=123')
        .set('Authorization', TOKEN_A);

      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toEqual(MID_401);
    });
  });

  describe('los demás errores no cambian', () => {
    it('500 del CRUD en GET /contratos-generales/5 sigue en 500', async () => {
      parametrosVacios();
      nock(CRUD)
        .get('/v1/contratos-generales/5')
        .times(4)
        .reply(500, { Success: false, Status: '500' });

      const respuesta = await request(app.getHttpServer())
        .get('/contratos-generales/5')
        .set('Authorization', TOKEN_A);

      expect(respuesta.status).toBe(500);
    }, 20000);

    it('404 del CRUD en GET /contratos-generales/5 sigue en 404', async () => {
      parametrosVacios();
      nock(CRUD)
        .get('/v1/contratos-generales/5')
        .reply(404, { Success: false, Status: '404' });

      await request(app.getHttpServer())
        .get('/contratos-generales/5')
        .set('Authorization', TOKEN_A)
        .expect(404);
    });

    it('400 del CRUD en POST /amparos-polizas sigue en 206 con el error', async () => {
      nock(CRUD)
        .post('/v1/amparos-polizas')
        .reply(400, { Success: false, Status: '400', Message: 'inválido' });

      const respuesta = await request(app.getHttpServer())
        .post('/amparos-polizas')
        .set('Authorization', TOKEN_A)
        .send([{ amparo_id: 1 }])
        .expect(201);

      expect(respuesta.body.Status).toBe(206);
    });
  });
});
