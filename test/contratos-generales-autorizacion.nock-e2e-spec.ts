import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CacheModule } from '@nestjs/cache-manager';
import request from 'supertest';
import nock from 'nock';
import { ContratoGeneralModule } from '../src/contrato-general/contrato-general.module';
import { environment } from '../src/environments/environment';

const CRUD = 'http://crud.test/v1';
const WSO2 = 'http://wso2.test/oauth2';
const AUTH_MID = 'http://authmid.test/v1';

const RECTORIA = environment.UNIDADES_EJECUTORAS.RECTORIA;
const IDEXUD = environment.UNIDADES_EJECUTORAS.IDEXUD;

describe('Contratos generales POST/PUT autorización por unidad ejecutora (#430, e2e con nock)', () => {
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
              PARAMETROS_CRUD_SERVICE: 'http://parametros.test/v1/',
              ORDENADOR_SUPERVISOR_MID_SERVICE: 'http://ordenador.test/',
              WSO2_OAUTH_SERVICE: WSO2,
              AUTENTICACION_MID_SERVICE: AUTH_MID,
            }),
          ],
        }),
        CacheModule.register({ isGlobal: true }),
        ContratoGeneralModule,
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

  function mockRoles(roles: string[], email = 'usuario@udistrital.edu.co') {
    nock('http://wso2.test')
      .get('/oauth2/userinfo')
      .matchHeader('authorization', 'Bearer tok-prueba')
      .reply(200, { email });

    nock('http://authmid.test')
      .post('/v1/token/userRol', { user: email })
      .matchHeader('authorization', 'Bearer tok-prueba')
      .reply(200, { email, role: roles });
  }

  it('POST 401: rechaza sin encabezado Authorization y no escribe en el CRUD', async () => {
    const crudScope = nock('http://crud.test').post('/v1/contratos-generales').reply(201, {});

    const res = await request(app.getHttpServer())
      .post('/contratos-generales')
      .send({ unidad_ejecutora_id: RECTORIA, tipo_contrato_id: 6537 });

    expect(res.status).toBe(401);
    expect(crudScope.isDone()).toBe(false);
  });

  it('POST 201: abogado de Rectoría (ABOGADO_CONTRATACION_RECTOR) registra en su unidad', async () => {
    mockRoles(['ABOGADO_CONTRATACION_RECTOR']);
    const payload = {
      unidad_ejecutora_id: RECTORIA,
      vigencia_id: 9001,
      consecutivo_elaboracion: '15',
    };
    nock('http://crud.test')
      .post('/v1/contratos-generales', payload)
      .reply(201, { Success: true, Status: '201', Data: { id: 101, ...payload } });

    const res = await request(app.getHttpServer())
      .post('/contratos-generales')
      .set('Authorization', 'Bearer tok-prueba')
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body.Data.id).toBe(101);
  });

  it('POST 403: abogado de Rectoría que altera la solicitud a IDEXUD es rechazado sin tocar el CRUD', async () => {
    mockRoles(['ABOGADO_CONTRATACION_RECTOR']);
    const crudScope = nock('http://crud.test').post('/v1/contratos-generales').reply(201, {});

    const res = await request(app.getHttpServer())
      .post('/contratos-generales')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ unidad_ejecutora_id: IDEXUD, vigencia_id: 9001 });

    expect(res.status).toBe(403);
    expect(res.body.Success).toBe(false);
    expect(crudScope.isDone()).toBe(false);
  });

  it('POST 403: usuario sin unidad autorizada (ORDENADOR_DEL_GASTO) es rechazado', async () => {
    mockRoles(['ORDENADOR_DEL_GASTO']);

    const res = await request(app.getHttpServer())
      .post('/contratos-generales')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ unidad_ejecutora_id: RECTORIA });

    expect(res.status).toBe(403);
  });

  it('POST 409: propaga el conflicto de consecutivo del CRUD cuando la unidad sí está autorizada', async () => {
    mockRoles(['ABOGADO_CONTRATACION_IDEXUD']);
    nock('http://crud.test')
      .post('/v1/contratos-generales')
      .reply(409, { Success: false, Status: '409', Message: 'duplicate key' });

    const res = await request(app.getHttpServer())
      .post('/contratos-generales')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ unidad_ejecutora_id: IDEXUD, consecutivo_elaboracion: '1' });

    expect(res.status).toBe(409);
  });

  it('PUT 403: impide a un abogado de Rectoría modificar un contrato existente de IDEXUD', async () => {
    mockRoles(['ABOGADO_CONTRATACION_RECTOR']);
    nock('http://crud.test')
      .get('/v1/contratos-generales/42')
      .reply(200, { Success: true, Status: '200', Data: { id: 42, unidad_ejecutora_id: IDEXUD } });
    const putScope = nock('http://crud.test').put('/v1/contratos-generales/42').reply(200, {});

    const res = await request(app.getHttpServer())
      .put('/contratos-generales/42')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ objeto: 'Intento no autorizado' });

    expect(res.status).toBe(403);
    expect(putScope.isDone()).toBe(false);
  });

  it('PUT 403: impide cambiar unidad_ejecutora_id de un contrato propio hacia una unidad no autorizada', async () => {
    mockRoles(['ABOGADO_CONTRATACION_RECTOR']);
    const putScope = nock('http://crud.test').put('/v1/contratos-generales/42').reply(200, {});

    const res = await request(app.getHttpServer())
      .put('/contratos-generales/42')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ unidad_ejecutora_id: IDEXUD });

    expect(res.status).toBe(403);
    expect(putScope.isDone()).toBe(false);
  });

  it('PUT 200: abogado de ambas unidades actualiza contratos de Rectoría e IDEXUD', async () => {
    mockRoles(['ABOGADO_CONTRATACION_RECTOR', 'ABOGADO_CONTRATACION_IDEXUD']);
    nock('http://crud.test')
      .get('/v1/contratos-generales/42')
      .reply(200, { Success: true, Status: '200', Data: { id: 42, unidad_ejecutora_id: IDEXUD } });
    nock('http://crud.test')
      .put('/v1/contratos-generales/42', { objeto: 'Ajuste válido' })
      .reply(200, { Success: true, Status: '200', Data: { id: 42, objeto: 'Ajuste válido' } });

    const res = await request(app.getHttpServer())
      .put('/contratos-generales/42')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ objeto: 'Ajuste válido' });

    expect(res.status).toBe(200);
    expect(res.body.Data.objeto).toBe('Ajuste válido');
  });

  it('POST 401: rechaza un token que userinfo no acepta, sin consultar roles ni escribir', async () => {
    nock('http://wso2.test').get('/oauth2/userinfo').reply(401, {});
    const crudScope = nock('http://crud.test').post('/v1/contratos-generales').reply(201, {});

    const res = await request(app.getHttpServer())
      .post('/contratos-generales')
      .set('Authorization', 'Bearer tok-vencido')
      .send({ unidad_ejecutora_id: RECTORIA });

    expect(res.status).toBe(401);
    expect(res.body.Message).toBe('Token de acceso inválido o expirado');
    expect(crudScope.isDone()).toBe(false);
  });

  it.each([
    ['sin unidad', {}],
    ['con unidad no numérica', { unidad_ejecutora_id: 'invalido' }],
    ['con unidad negativa', { unidad_ejecutora_id: -1 }],
  ])('POST 400: %s, sin consultar roles ni tocar el CRUD', async (_caso, cuerpo) => {
    const wso2Scope = nock('http://wso2.test').get('/oauth2/userinfo').reply(200, {});
    const crudScope = nock('http://crud.test').post('/v1/contratos-generales').reply(201, {});

    const res = await request(app.getHttpServer())
      .post('/contratos-generales')
      .set('Authorization', 'Bearer tok-prueba')
      .send(cuerpo);

    expect(res.status).toBe(400);
    expect(wso2Scope.isDone()).toBe(false);
    expect(crudScope.isDone()).toBe(false);
  });

  it('POST 403: usuario sin roles es rechazado sin tocar el CRUD', async () => {
    mockRoles([]);
    const crudScope = nock('http://crud.test').post('/v1/contratos-generales').reply(201, {});

    const res = await request(app.getHttpServer())
      .post('/contratos-generales')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ unidad_ejecutora_id: RECTORIA });

    expect(res.status).toBe(403);
    expect(res.body.Message).toBe(
      'Su usuario no tiene una unidad ejecutora autorizada para registrar contratos',
    );
    expect(crudScope.isDone()).toBe(false);
  });

  it.each([
    ['JEFE_CONTRATACION_RECTOR', IDEXUD],
    ['JEFE_CONTRATACION_IDEXUD', RECTORIA],
  ])('POST 201: el jefe (%s) registra en cualquier unidad', async (rol, unidad) => {
    mockRoles([rol]);
    const payload = { unidad_ejecutora_id: unidad, vigencia_id: 9001 };
    const crudScope = nock('http://crud.test')
      .post('/v1/contratos-generales', payload)
      .reply(201, { Success: true, Status: '201', Data: { id: 103, ...payload } });

    const res = await request(app.getHttpServer())
      .post('/contratos-generales')
      .set('Authorization', 'Bearer tok-prueba')
      .send(payload);

    expect(res.status).toBe(201);
    expect(crudScope.isDone()).toBe(true);
  });

  it('PUT 401: rechaza sin encabezado Authorization sin leer ni escribir el contrato', async () => {
    const getScope = nock('http://crud.test').get('/v1/contratos-generales/42').reply(200, {});
    const putScope = nock('http://crud.test').put('/v1/contratos-generales/42').reply(200, {});

    const res = await request(app.getHttpServer())
      .put('/contratos-generales/42')
      .send({ objeto: 'Sin sesión' });

    expect(res.status).toBe(401);
    expect(res.body.Message).toBe('Token de autorización requerido');
    expect(getScope.isDone()).toBe(false);
    expect(putScope.isDone()).toBe(false);
  });

  it('PUT 403: usuario sin roles no puede modificar contratos', async () => {
    mockRoles([]);
    const putScope = nock('http://crud.test').put('/v1/contratos-generales/42').reply(200, {});

    const res = await request(app.getHttpServer())
      .put('/contratos-generales/42')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ objeto: 'Sin rol' });

    expect(res.status).toBe(403);
    expect(putScope.isDone()).toBe(false);
  });

  it('PUT 400: rechaza una unidad_ejecutora_id inválida sin tocar el CRUD', async () => {
    mockRoles(['ABOGADO_CONTRATACION_RECTOR']);
    const putScope = nock('http://crud.test').put('/v1/contratos-generales/42').reply(200, {});

    const res = await request(app.getHttpServer())
      .put('/contratos-generales/42')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ unidad_ejecutora_id: 'invalido' });

    expect(res.status).toBe(400);
    expect(putScope.isDone()).toBe(false);
  });

  it('PUT 403: el cambio de unidad hacia la propia no basta si el contrato es de otra unidad', async () => {
    mockRoles(['ABOGADO_CONTRATACION_RECTOR']);
    nock('http://crud.test')
      .get('/v1/contratos-generales/42')
      .reply(200, { Success: true, Status: '200', Data: { id: 42, unidad_ejecutora_id: IDEXUD } });
    const putScope = nock('http://crud.test').put('/v1/contratos-generales/42').reply(200, {});

    const res = await request(app.getHttpServer())
      .put('/contratos-generales/42')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ unidad_ejecutora_id: RECTORIA });

    expect(res.status).toBe(403);
    expect(putScope.isDone()).toBe(false);
  });

  it('PUT 200: el jefe cambia la unidad de un contrato de Rectoría a IDEXUD', async () => {
    mockRoles(['JEFE_CONTRATACION_RECTOR']);
    nock('http://crud.test')
      .get('/v1/contratos-generales/42')
      .reply(200, { Success: true, Status: '200', Data: { id: 42, unidad_ejecutora_id: RECTORIA } });
    const putScope = nock('http://crud.test')
      .put('/v1/contratos-generales/42', { unidad_ejecutora_id: IDEXUD })
      .reply(200, { Success: true, Status: '200', Data: { id: 42, unidad_ejecutora_id: IDEXUD } });

    const res = await request(app.getHttpServer())
      .put('/contratos-generales/42')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ unidad_ejecutora_id: IDEXUD });

    expect(res.status).toBe(200);
    expect(putScope.isDone()).toBe(true);
  });

  it('PUT 404: un contrato inexistente responde 404 sin escribir', async () => {
    mockRoles(['ABOGADO_CONTRATACION_RECTOR']);
    nock('http://crud.test')
      .get('/v1/contratos-generales/999')
      .reply(404, { Success: false, Status: '404', Message: 'no existe' });
    const putScope = nock('http://crud.test').put('/v1/contratos-generales/999').reply(200, {});

    const res = await request(app.getHttpServer())
      .put('/contratos-generales/999')
      .set('Authorization', 'Bearer tok-prueba')
      .send({ objeto: 'Ajuste' });

    expect(res.status).toBe(404);
    expect(putScope.isDone()).toBe(false);
  });
});
