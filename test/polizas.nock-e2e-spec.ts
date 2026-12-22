import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import request from 'supertest';
import nock from 'nock';
import { PolizasModule } from './../src/polizas/polizas.module';
import { environment } from '../src/environments/environment';
import { ENTORNO_POLIZAS_PRUEBA } from './utils/entorno-polizas';

// e2e sin red real: controllers + service + axios reales, gestion_contractual_crud
// simulado con nock. Verifica que el MID traduce rutas, filtros y cuerpos al
// formato del CRUD y conserva la forma de respuesta que usan sus consumidores.
const CRUD = 'http://crud.test/v1';

const filtroContrato = (contratoId: number) =>
  JSON.stringify({ contrato_general_id: contratoId, activo: true });
const queryCrud = (contratoId: number) =>
  `contrato_general_id.id:${contratoId},activo:true`;

describe('Pólizas y amparos-polizas (e2e con nock)', () => {
  let app: INestApplication;

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect('127.0.0.1');
  });

  beforeEach(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              GESTION_CONTRACTUAL_CRUD_SERVICE: CRUD,
              // ServiciosModule crea todos los servicios externos: sin estas
              // variables el MID no arranca.
              PARAMETROS_CRUD_SERVICE: 'http://parametros.test/v1/',
              ORDENADOR_SUPERVISOR_MID_SERVICE: 'http://ordenador.test/',
              // Ids ficticios de los estados de póliza (#447).
              ...ENTORNO_POLIZAS_PRUEBA,
            }),
          ],
        }),
        PolizasModule,
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    nock.cleanAll();
    await app.close();
  });

  afterAll(() => {
    nock.enableNetConnect();
  });

  describe('polizas', () => {
    it('GET 200: traduce el filtro y devuelve la forma de los consumidores', async () => {
      const body = {
        Success: true,
        Status: '200',
        Message: 'Request successful',
        Data: [
          {
            id: 1,
            contrato_general_id: { id: 10, numero_contrato: null },
            fecha_fin: '2026-12-31T00:00:00Z',
          },
        ],
        Metadata: { total: 1 },
      };
      const crud = nock(CRUD)
        .get('/polizas')
        .query({ query: queryCrud(10), limit: '1' })
        .reply(200, body);

      const res = await request(app.getHttpServer())
        .get('/polizas')
        .query({ query: filtroContrato(10), limit: 1 })
        .expect(200);

      expect(res.body).toEqual({
        ...body,
        Status: 200,
        Data: [{ id: 1, contrato_general_id: 10, fecha_fin: '2026-12-31' }],
      });
      expect(crud.isDone()).toBe(true);
    });

    // POST y PUT validan token, rol, unidad y estado (#447): sus casos están en
    // estados-poliza.nock-e2e-spec.ts. Aquí solo se verifica que sin token no
    // llegan al CRUD.
    it('POST 401: sin token no llega al CRUD', async () => {
      const crud = nock(CRUD).post(/.*/).reply(201, {});

      await request(app.getHttpServer())
        .post('/polizas')
        .send({
          contrato_general_id: 10,
          usuario_id: 7,
          usuario_rol: 'ABOGADO_CONTRATACION_RECTOR',
        })
        .expect(401);

      expect(crud.isDone()).toBe(false);
    });

    it('PUT 401: sin token no llega al CRUD', async () => {
      const crud = nock(CRUD).put(/.*/).reply(200, {});

      await request(app.getHttpServer())
        .put('/polizas/9')
        .send({
          numero_poliza: 'X',
          usuario_rol: 'ABOGADO_CONTRATACION_RECTOR',
        })
        .expect(401);

      expect(crud.isDone()).toBe(false);
    });

    it('PUT 400: id no entero no llega al CRUD', async () => {
      const crud = nock(CRUD).put(/.*/).reply(200, {});

      await request(app.getHttpServer())
        .put('/polizas/abc')
        .send({})
        .expect(400);

      expect(crud.isDone()).toBe(false);
    });
  });

  describe('amparos-polizas', () => {
    it('GET 200: traduce filtro y orden', async () => {
      const crud = nock(CRUD)
        .get('/amparos-polizas')
        .query({
          query: queryCrud(10),
          limit: '0',
          sortby: 'id',
          order: 'asc',
        })
        .reply(200, { Success: true, Status: '200', Data: [{ id: 1 }] });

      const res = await request(app.getHttpServer())
        .get('/amparos-polizas')
        .query({
          query: filtroContrato(10),
          limit: 0,
          sortBy: 'id',
          orderBy: 'ASC',
        })
        .expect(200);

      expect(res.body.Data).toEqual([{ id: 1 }]);
      expect(crud.isDone()).toBe(true);
    });

    it('POST en lote: registra los amparos de a uno y responde Status 206 si alguno falla', async () => {
      const amparos = [
        { contrato_general_id: 10, amparo_id: 6602 },
        { contrato_general_id: 10, amparo_id: 0 },
      ];
      nock(CRUD)
        .post('/amparos-polizas', {
          contrato_general_id: { id: 10 },
          amparo_id: 6602,
        })
        .reply(201, { Status: '201', Data: { id: 1 } });
      nock(CRUD)
        .post('/amparos-polizas', {
          contrato_general_id: { id: 10 },
          amparo_id: 0,
        })
        .reply(400, { Status: '400', Message: 'amparo_id es obligatorio' });

      const res = await request(app.getHttpServer())
        .post('/amparos-polizas')
        .send(amparos)
        .expect(201);

      expect(res.body).toEqual({
        Success: true,
        Status: 206,
        Message: 'Algunos amparos no pudieron ser creados',
        Data: {
          creados: [{ id: 1 }],
          errores: [{ amparo: amparos[1], error: 'amparo_id es obligatorio' }],
        },
      });
    });

    // #447: antes de PUT y DELETE el MID consulta el amparo guardado y, si tiene póliza o
    // la recibe, la póliza y su contrato (ver amparos-polizas-bloqueo.nock-e2e-spec.ts).
    const amparoGuardadoSinPoliza = (id: number) =>
      nock(CRUD)
        .get(`/amparos-polizas/${id}`)
        .reply(200, {
          Success: true,
          Status: '200',
          Data: { id, poliza_id: null },
        });

    it('PUT 200: vincula el amparo a la póliza', async () => {
      const cambios = { poliza_id: 3, valor: 1000 };
      amparoGuardadoSinPoliza(5);
      // Póliza de IDEXUD: sin flujo del acta, no se consultan estados.
      nock(CRUD)
        .get('/polizas/3')
        .reply(200, {
          Success: true,
          Status: '200',
          Data: { id: 3, activo: true, contrato_general_id: { id: 10 } },
        });
      nock(CRUD)
        .get('/contratos-generales/10')
        .reply(200, {
          Success: true,
          Status: '200',
          Data: {
            id: 10,
            unidad_ejecutora_id: environment.UNIDADES_EJECUTORAS.IDEXUD,
          },
        });
      const crud = nock(CRUD)
        .put('/amparos-polizas/5', { ...cambios, poliza_id: { id: 3 } })
        .reply(200, {
          Success: true,
          Status: '200',
          Data: { id: 5, valor: 1000, poliza_id: { id: 3 } },
        });

      await request(app.getHttpServer())
        .put('/amparos-polizas/5')
        .send(cambios)
        .expect(200);

      expect(crud.isDone()).toBe(true);
    });

    it('DELETE 200: borrado lógico', async () => {
      amparoGuardadoSinPoliza(5);
      const crud = nock(CRUD)
        .delete('/amparos-polizas/5')
        .reply(200, {
          Success: true,
          Status: '200',
          Data: { Id: 5 },
        });

      const res = await request(app.getHttpServer())
        .delete('/amparos-polizas/5')
        .expect(200);

      expect(res.body.Data).toEqual({ Id: 5 });
      expect(crud.isDone()).toBe(true);
    });

    it('DELETE 500: no reintenta escrituras', async () => {
      amparoGuardadoSinPoliza(5);
      const crud = nock(CRUD)
        .delete('/amparos-polizas/5')
        .times(2)
        .reply(500, { Success: false, Status: 500 });

      await request(app.getHttpServer())
        .delete('/amparos-polizas/5')
        .expect(500);

      expect(crud.pendingMocks()).toHaveLength(1);
    });

    it('GET reintenta ante 503 y responde 200', async () => {
      nock(CRUD).get('/amparos-polizas').query(true).reply(503, {});
      nock(CRUD)
        .get('/amparos-polizas')
        .query(true)
        .reply(200, { Success: true, Status: '200', Data: [] });

      await request(app.getHttpServer()).get('/amparos-polizas').expect(200);
    }, 10000);
  });
});
