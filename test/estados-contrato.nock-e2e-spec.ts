import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CacheModule } from '@nestjs/cache-manager';
import request from 'supertest';
import nock from 'nock';
import { GestionContractualCrudService } from './../src/services/gestion-contractual-crud.service';
import { ContratoGeneralModule } from './../src/contrato-general/contrato-general.module';

// EN_REVISION_CONTRAPARTES y MINUTA_APROBADA están en 0 hasta que Parámetros cree los
// estados; con ids simulados, la máquina de estados tiene las transiciones C7 y C17 que usan
// estas pruebas. jest.mock se ejecuta antes que el resto del archivo: los ids van escritos
// dentro de la fábrica.
jest.mock('src/environments/environment', () => {
  const { environment } = jest.requireActual('src/environments/environment');
  return {
    environment: {
      ...environment,
      ESTADOS_INTERNOS: {
        ...environment.ESTADOS_INTERNOS,
        EN_REVISION_CONTRAPARTES: 99997,
        MINUTA_APROBADA: 99996,
      },
    },
  };
});
const EN_REVISION_CONTRAPARTES = 99997;
const MINUTA_APROBADA = 99996;

// e2e sin red real: POST /contratos-generales/estados?contrato_id= con el CRUD simulado con nock.
// Verifica el orden (número antes del estado), el reintento ante un 409 de la única y la
// validación de contrato_id (udistrital/argo_documentacion#414) y la validación de la
// transición con la máquina de estados (udistrital/argo_documentacion#428).
const CRUD = 'http://crud.test/v1';
const TERCEROS = 'http://terceros.test';
const TOKEN = 'Bearer tok-prueba';
// Roles del usuario según su token (WSO2 userinfo + autenticacion_mid).
const tokenConRoles = (roles: string[], documento?: string) => {
  const email = 'usuario@udistrital.edu.co';
  nock('http://wso2.test')
    .get('/oauth2/userinfo')
    .matchHeader('authorization', TOKEN)
    .reply(200, { email });
  nock('http://authmid.test')
    .post('/v1/token/userRol', { user: email })
    .matchHeader('authorization', TOKEN)
    .reply(200, { email, role: roles, documento });
};
const SUSCRITO = 6774;
const POR_SUSCRIBIR = 6773;
const EN_REVISION_JEFE = 6800;
const APROBADO_JEFE = 6809;
// C7 de Rectoría: el jefe aprueba y envía a firma; el contrato pasa a SUSCRITO.
const cambio = {
  estado_parametro_id: SUSCRITO,
  estado_interno_parametro_id: EN_REVISION_CONTRAPARTES,
  usuario_id: 7,
  usuario_rol: 'JEFE_CONTRATACION_RECTOR',
};
// Consulta del estado interno actual que hace el MID antes de validar.
const consultaEstadoActual = {
  query: 'contrato_general_id.id:42,actual:true,activo:true',
  sortby: 'fecha_creacion,id',
  order: 'desc',
  limit: '1',
};
const estadoActual = (
  estado_interno_parametro_id: number,
  estado_parametro_id?: number,
) => ({
  Status: '200',
  Data: [
    {
      id: 2,
      estado_interno_parametro_id,
      actual: true,
      ...(estado_parametro_id && { estado_parametro_id }),
    },
  ],
});
const RUTA = '/contratos-generales/estados?contrato_id=42';
// Cuerpo del PUT al entrar a SUSCRITO: los campos esperados más fecha_suscripcion (YYYY-MM-DD a medianoche).
const conFecha = (cuerpo: any, campos: Record<string, unknown>) =>
  /^\d{4}-\d{2}-\d{2}T00:00:00Z$/.test(cuerpo.fecha_suscripcion) &&
  Object.entries(campos).every(([campo, valor]) => cuerpo[campo] === valor) &&
  Object.keys(cuerpo).length === Object.keys(campos).length + 1;
const contrato = {
  id: 42,
  unidad_ejecutora_id: 6818,
  vigencia_id: 9001,
  numero_contrato: null,
  proveedor_numero_documento: '123',
};

describe('POST /contratos-generales/estados?contrato_id= (e2e con nock)', () => {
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
              // ServiciosModule crea todos los servicios externos: sin esta
              // variable el MID no arranca.
              ORDENADOR_SUPERVISOR_MID_SERVICE: 'http://ordenador.test/',
              WSO2_OAUTH_SERVICE: 'http://wso2.test/oauth2',
              AUTENTICACION_MID_SERVICE: 'http://authmid.test/v1',
              TERCEROS_CRUD_SERVICE: TERCEROS,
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

  describe('rol del usuario según su token', () => {
    const crudSinLlamar = () =>
      nock(CRUD)
        .get(/.*/)
        .reply(200, { Data: contrato })
        .post(/.*/)
        .reply(201, { Data: { id: 1 } });

    it('401: sin token no llama al CRUD', async () => {
      const crud = crudSinLlamar();

      await request(app.getHttpServer()).post(RUTA).send(cambio).expect(401);

      expect(crud.isDone()).toBe(false);
    });

    it('403: el rol del cuerpo no está en el token y no llama al CRUD', async () => {
      tokenConRoles(['ABOGADO_CONTRATACION_RECTOR']);
      const crud = crudSinLlamar();

      const res = await request(app.getHttpServer())
        .post(RUTA)
        .set('Authorization', TOKEN)
        .send(cambio)
        .expect(403);

      expect(res.body.Message).toBe(
        'El rol JEFE_CONTRATACION_RECTOR no está asignado a su usuario',
      );
      expect(crud.isDone()).toBe(false);
    });
  });

  it('400: el cuerpo no puede traer numero_contrato y no llama al CRUD', async () => {
    const crud = nock(CRUD)
      .get('/contratos-generales/42')
      .reply(200, { Data: contrato });

    const res = await request(app.getHttpServer())
      .post(RUTA)
      .send({ ...cambio, numero_contrato: '99' })
      .expect(400);

    expect(JSON.stringify(res.body)).toContain('numero_contrato');
    expect(crud.isDone()).toBe(false);
  });

  it.each([0, -3])(
    '400: usuario_id %p no es un entero positivo y no llama al CRUD',
    async (usuario_id) => {
      const crud = nock(CRUD)
        .get('/contratos-generales/42')
        .reply(200, { Data: contrato });

      const res = await request(app.getHttpServer())
        .post(RUTA)
        .send({ ...cambio, usuario_id })
        .expect(400);

      expect(JSON.stringify(res.body)).toContain('usuario_id');
      expect(crud.isDone()).toBe(false);
    },
  );

  it('201: ante un 409 del número recalcula, reintenta y luego registra el estado', async () => {
    const crud = nock(CRUD)
      .get('/contratos-generales/42')
      .reply(200, { Status: '200', Data: contrato })
      .get('/estados-contrato/')
      .query(consultaEstadoActual)
      .reply(200, estadoActual(APROBADO_JEFE))
      .post('/contratos-generales/conteo-numero-contrato', {
        unidad_ejecutora_id: 6818,
        vigencia_id: 9001,
        estado: SUSCRITO,
      })
      .times(2)
      .reply(200, { Success: true, Status: '200', Data: 4 })
      .put('/contratos-generales/42', (cuerpo) =>
        conFecha(cuerpo, { numero_contrato: '5' }),
      )
      .reply(409, {
        Success: false,
        Status: '409',
        Message: 'numero_contrato repetido',
      })
      .put('/contratos-generales/42', (cuerpo) =>
        conFecha(cuerpo, { numero_contrato: '6' }),
      )
      .reply(200, {
        Status: '200',
        Data: { ...contrato, numero_contrato: '6' },
      })
      .post('/estados-contrato/', {
        ...cambio,
        contrato_general_id: { id: 42 },
      })
      .reply(201, { Status: '201', Data: { id: 3, actual: true } });
    tokenConRoles([cambio.usuario_rol]);

    const res = await request(app.getHttpServer())
      .post(RUTA)
      .set('Authorization', TOKEN)
      .send(cambio)
      .expect(201);

    expect(res.body).toEqual({
      Success: true,
      Status: 201,
      Message: 'Estado del contrato registrado',
      Data: { estado: { id: 3, actual: true }, numero_contrato: '6' },
    });
    expect(crud.isDone()).toBe(true);
  });

  it('409: si choca dos veces no registra el estado', async () => {
    nock(CRUD)
      .get('/contratos-generales/42')
      .reply(200, { Data: contrato })
      .get('/estados-contrato/')
      .query(true)
      .reply(200, estadoActual(APROBADO_JEFE))
      .post('/contratos-generales/conteo-numero-contrato')
      .times(2)
      .reply(200, { Success: true, Status: '200', Data: 4 })
      .put('/contratos-generales/42')
      .times(2)
      .reply(409, {
        Success: false,
        Status: '409',
        Message: 'numero_contrato repetido',
      });
    const estado = nock(CRUD).post('/estados-contrato/').reply(201, {});
    tokenConRoles([cambio.usuario_rol]);

    await request(app.getHttpServer())
      .post(RUTA)
      .set('Authorization', TOKEN)
      .send(cambio)
      .expect(409);

    expect(estado.isDone()).toBe(false);
  });

  it('201: registra un estado sin número con el id de contrato_id', async () => {
    // C4 de Rectoría: el jefe aprueba.
    const enRevision = {
      ...cambio,
      estado_parametro_id: POR_SUSCRIBIR,
      estado_interno_parametro_id: APROBADO_JEFE,
    };
    const crud = nock(CRUD)
      .get('/contratos-generales/42')
      .reply(200, { Status: '200', Data: contrato })
      .get('/estados-contrato/')
      .query(consultaEstadoActual)
      .reply(200, estadoActual(EN_REVISION_JEFE))
      .post('/estados-contrato/', {
        ...enRevision,
        contrato_general_id: { id: 42 },
      })
      .reply(201, { Status: '201', Data: { id: 4, actual: true } });
    tokenConRoles([enRevision.usuario_rol]);

    const res = await request(app.getHttpServer())
      .post(RUTA)
      .set('Authorization', TOKEN)
      .send(enRevision)
      .expect(201);

    expect(res.body).toEqual({
      Success: true,
      Status: 201,
      Message: 'Estado del contrato registrado',
      Data: { estado: { id: 4, actual: true }, numero_contrato: null },
    });
    expect(crud.isDone()).toBe(true);
  });

  it('201: la segunda firma de Rectoría registra también MINUTA_APROBADA (C17), en la misma solicitud', async () => {
    const [EN_FIRMA_ORDENADOR, FIRMADO_ORDENADOR] = [6801, 6808];
    const [EN_FIRMA_CONTRATISTA, FIRMADO_CONTRATISTA] = [6802, 6804];
    // C13: firma el contratista; el ordenador ya había firmado en la ronda.
    const firma = {
      estado_parametro_id: SUSCRITO,
      estado_interno_parametro_id: FIRMADO_CONTRATISTA,
      usuario_id: 7,
      usuario_rol: 'PROVEEDOR',
    };
    const crud = nock(CRUD)
      // Una lectura para validar al contratista y otra para registrar el estado.
      .get('/contratos-generales/42')
      .times(2)
      .reply(200, { Status: '200', Data: { ...contrato, numero_contrato: 'R-1' } })
      .get('/estados-contrato/')
      .query(consultaEstadoActual)
      .reply(200, estadoActual(EN_FIRMA_CONTRATISTA, SUSCRITO))
      .post('/estados-contrato/', { ...firma, contrato_general_id: { id: 42 } })
      .reply(201, { Status: '201', Data: { id: 10, actual: true } })
      .get('/estados-contrato/')
      .query({
        query: 'contrato_general_id.id:42,activo:true',
        sortby: 'fecha_creacion,id',
        order: 'asc',
        limit: '0',
      })
      .reply(200, {
        Status: '200',
        Data: [
          EN_REVISION_CONTRAPARTES,
          EN_FIRMA_ORDENADOR,
          FIRMADO_ORDENADOR,
          EN_FIRMA_CONTRATISTA,
          FIRMADO_CONTRATISTA,
        ].map((estado_interno_parametro_id) => ({ estado_interno_parametro_id })),
      })
      .get('/estados-contrato/')
      .query(consultaEstadoActual)
      .reply(200, estadoActual(FIRMADO_CONTRATISTA, SUSCRITO))
      .post('/estados-contrato/', {
        estado_parametro_id: SUSCRITO,
        estado_interno_parametro_id: MINUTA_APROBADA,
        usuario_id: 7,
        usuario_rol: 'PROVEEDOR',
        contrato_general_id: { id: 42 },
      })
      .reply(201, { Status: '201', Data: { id: 11, actual: true } });
    tokenConRoles([firma.usuario_rol], '123');

    const res = await request(app.getHttpServer())
      .post(RUTA)
      .set('Authorization', TOKEN)
      .send(firma)
      .expect(201);

    expect(res.body.Data).toEqual({
      estado: { id: 10, actual: true },
      numero_contrato: 'R-1',
      cierre: {
        estado_interno_parametro_id: MINUTA_APROBADA,
        estado_parametro_id: SUSCRITO,
      },
    });
    expect(crud.isDone()).toBe(true);
  });

  it.each([['1234'], [undefined]])(
    '403: el proveedor con documento %s no toma, firma ni rechaza un contrato que no es suyo',
    async (documento) => {
      // Solo se lee el contrato: otra llamada al CRUD haría fallar la solicitud con otro código.
      const crud = nock(CRUD)
        .get('/contratos-generales/42')
        .reply(200, { Status: '200', Data: contrato });
      tokenConRoles(['PROVEEDOR'], documento);

      const res = await request(app.getHttpServer())
        .post(RUTA)
        .set('Authorization', TOKEN)
        .send({
          estado_parametro_id: SUSCRITO,
          estado_interno_parametro_id: 6804,
          usuario_id: 7,
          usuario_rol: 'PROVEEDOR',
        })
        .expect(403);

      expect(res.body.Message).toBe(
        'Solo el contratista del contrato puede realizar esta acción',
      );
      expect(crud.isDone()).toBe(true);
    },
  );

  it('502 si no hay documento porque autenticacion_mid no respondió, sin llamar al CRUD', async () => {
    const crud = nock(CRUD).get(/.*/).reply(500);
    nock('http://wso2.test')
      .get('/oauth2/userinfo')
      .reply(200, { email: 'usuario@udistrital.edu.co', role: ['PROVEEDOR'] });
    nock('http://authmid.test').persist().post('/v1/token/userRol').reply(500);
    const res = await request(app.getHttpServer())
      .post(RUTA)
      .set('Authorization', TOKEN)
      .send({
        estado_parametro_id: SUSCRITO,
        estado_interno_parametro_id: 6804,
        usuario_id: 7,
        usuario_rol: 'PROVEEDOR',
      })
      .expect(502);
    expect(res.body.Message).toBe(
      'No fue posible consultar el documento del usuario',
    );
    expect(crud.isDone()).toBe(false);
  });

  describe('el abogado envía al jefe o declina el contrato', () => {
    const envio = {
      estado_parametro_id: POR_SUSCRIBIR,
      estado_interno_parametro_id: EN_REVISION_JEFE,
      usuario_id: 99,
      usuario_rol: 'ABOGADO_CONTRATACION_RECTOR',
    };
    const enviar = (cambioDeEstado = envio) => {
      tokenConRoles([envio.usuario_rol], '123');
      nock(TERCEROS)
        .get('/v1/tercero/identificacion')
        .query({ query: '123' })
        .reply(200, [{ Tercero: { Id: 99 }, Identificacion: { Numero: '123' } }]);
      return request(app.getHttpServer())
        .post(RUTA)
        .set('Authorization', TOKEN)
        .send(cambioDeEstado);
    };

    it('201 si lo creó', async () => {
      const crud = nock(CRUD)
        .get('/contratos-generales/42')
        .times(2)
        .reply(200, { Status: '200', Data: { ...contrato, usuario_id: 99 } })
        .get('/estados-contrato/')
        .query(consultaEstadoActual)
        .reply(200, estadoActual(6799))
        .post('/estados-contrato/', { ...envio, contrato_general_id: { id: 42 } })
        .reply(201, { Status: '201', Data: { id: 5, actual: true } });
      await enviar().expect(201);
      expect(crud.isDone()).toBe(true);
    });

    it.each([
      ['enviarlo', envio],
      [
        'declinarlo',
        { ...envio, estado_parametro_id: 6775, estado_interno_parametro_id: 6807 },
      ],
    ])('403 al %s si lo creó otro, sin registrar el estado', async (_accion, cambioDeEstado) => {
      const crud = nock(CRUD)
        .get('/contratos-generales/42')
        .reply(200, { Status: '200', Data: { ...contrato, usuario_id: 50 } });
      const res = await enviar(cambioDeEstado).expect(403);
      expect(res.body.Message).toBe(
        'Solo el abogado que creó el contrato puede enviarlo a revisión o declinarlo',
      );
      expect(crud.isDone()).toBe(true);
    });
  });

  it('500: si el CRUD rechaza el cierre dos veces, el cliente recibe su error sin cambios', async () => {
    const [EN_FIRMA_CONTRATISTA, FIRMADO_CONTRATISTA] = [6802, 6804];
    const firma = {
      estado_parametro_id: SUSCRITO,
      estado_interno_parametro_id: FIRMADO_CONTRATISTA,
      usuario_id: 7,
      usuario_rol: 'PROVEEDOR',
    };
    // Cuerpo del customerror del CRUD (utils_oas): debe llegar al cliente tal cual.
    const errorDelCrud = {
      Success: false,
      Status: '500',
      Message: 'Error service InternalServerError: estado no registrado',
      Data: null,
    };
    const crud = nock(CRUD)
      // Una lectura para validar al contratista y otra para registrar el estado.
      .get('/contratos-generales/42')
      .times(2)
      .reply(200, { Status: '200', Data: { ...contrato, numero_contrato: 'R-1' } })
      .get('/estados-contrato/')
      .query(consultaEstadoActual)
      .reply(200, estadoActual(EN_FIRMA_CONTRATISTA, SUSCRITO))
      .post('/estados-contrato/', { ...firma, contrato_general_id: { id: 42 } })
      .reply(201, { Status: '201', Data: { id: 10, actual: true } })
      .get('/estados-contrato/')
      .query((q) => q.order === 'asc')
      .reply(200, {
        Status: '200',
        Data: [EN_REVISION_CONTRAPARTES, 6801, 6808, EN_FIRMA_CONTRATISTA, FIRMADO_CONTRATISTA].map(
          (estado_interno_parametro_id) => ({ estado_interno_parametro_id }),
        ),
      })
      .get('/estados-contrato/')
      .query(consultaEstadoActual)
      .reply(200, estadoActual(FIRMADO_CONTRATISTA, SUSCRITO))
      .post('/estados-contrato/', (cuerpo) => cuerpo.estado_interno_parametro_id === MINUTA_APROBADA)
      .reply(500, errorDelCrud)
      // Antes de reintentar, el MID revisa que el primer intento no haya quedado registrado.
      .get('/estados-contrato/')
      .query(consultaEstadoActual)
      .reply(200, estadoActual(FIRMADO_CONTRATISTA, SUSCRITO))
      .post('/estados-contrato/', (cuerpo) => cuerpo.estado_interno_parametro_id === MINUTA_APROBADA)
      .reply(500, errorDelCrud);
    tokenConRoles([firma.usuario_rol], '123');

    const res = await request(app.getHttpServer())
      .post(RUTA)
      .set('Authorization', TOKEN)
      .send(firma)
      .expect(500);

    expect(res.body).toEqual(errorDelCrud);
    expect(crud.isDone()).toBe(true);
  });

  describe('máquina de estados (#428): no escribe una transición que la tabla no permite', () => {
    const sinEscribir = () =>
      nock(CRUD)
        .post(/.*/)
        .reply(201, { Data: { id: 9 } })
        .put(/.*/)
        .reply(200, { Data: {} });

    it.each([
      [
        '409 si el estado actual del contrato ya no es el de origen',
        EN_REVISION_JEFE,
        cambio,
        409,
      ],
      [
        '403 si el rol no es el del jefe de la unidad del contrato',
        APROBADO_JEFE,
        { ...cambio, usuario_rol: 'JEFE_CONTRATACION_IDEXUD' },
        403,
      ],
    ])('%s', async (_caso, actual, cuerpo, status) => {
      nock(CRUD)
        .get('/contratos-generales/42')
        .reply(200, { Status: '200', Data: contrato })
        .get('/estados-contrato/')
        .query(consultaEstadoActual)
        .reply(200, estadoActual(actual));
      const escritura = sinEscribir();
      tokenConRoles([cuerpo.usuario_rol]);

      const res = await request(app.getHttpServer())
        .post(RUTA)
        .set('Authorization', TOKEN)
        .send(cuerpo)
        .expect(status);

      expect(res.body).toEqual(
        expect.objectContaining({ Success: false, Status: status }),
      );
      expect(escritura.isDone()).toBe(false);
    });

    // El error del CRUD (customerror de utils_oas) llega al cliente con su estado y cuerpo
    // sin cambios, también cuando su estado coincide con los de la validación (403/409/422).
    const errorCrud = (status: number) => ({
      Success: false,
      Status: String(status),
      Message: `error ${status} del CRUD`,
      Data: { detalle: 'cuerpo original' },
    });

    it.each([
      ['PROVEEDOR', SUSCRITO, 6804, 500],
      ['PROVEEDOR', SUSCRITO, 6804, 404],
      ['ABOGADO_CONTRATACION_RECTOR', POR_SUSCRIBIR, EN_REVISION_JEFE, 500],
      ['ABOGADO_CONTRATACION_RECTOR', POR_SUSCRIBIR, EN_REVISION_JEFE, 404],
    ])('propaga tal cual el error del CRUD al validar el contrato de %s (%s/%s): %s', async (rol, general, interno, status) => {
      nock(CRUD)
        .get('/contratos-generales/42')
        .reply(status, errorCrud(status));
      const escritura = sinEscribir();
      tokenConRoles([rol], '123');

      const res = await request(app.getHttpServer())
        .post(RUTA)
        .set('Authorization', TOKEN)
        .send({
          estado_parametro_id: general,
          estado_interno_parametro_id: interno,
          usuario_id: 7,
          usuario_rol: rol,
        })
        .expect(status);

      expect(res.body).toEqual(errorCrud(status));
      expect(escritura.isDone()).toBe(false);
    });

    it.each([
      [500, errorCrud(500)],
      [403, errorCrud(403)],
      [
        401,
        {
          Success: false,
          Status: 401,
          Message: 'La solicitud no está autorizada en gestion_contractual_crud',
          Data: null,
        },
      ],
    ])('error %s del CRUD al validar el ordenador: conserva el status y no escribe', async (status, esperado) => {
      // La lectura se reintenta ante un 5xx: sin espera, para no alargar la prueba.
      (app.get(GestionContractualCrudService) as any).esperaReintentoMs = 1;
      nock(TERCEROS)
        .get('/v1/tercero/identificacion')
        .query({ query: '123' })
        .reply(200, [{ Tercero: { Id: 99 }, Identificacion: { Numero: '123' } }]);
      nock(CRUD)
        .persist()
        .get('/ordenadores')
        .query(true)
        .reply(status, errorCrud(status));
      const escritura = sinEscribir();
      tokenConRoles(['ORDENADOR_DEL_GASTO'], '123');

      const res = await request(app.getHttpServer())
        .post(RUTA)
        .set('Authorization', TOKEN)
        .send({
          estado_parametro_id: SUSCRITO,
          estado_interno_parametro_id: 6801,
          usuario_id: 7,
          usuario_rol: 'ORDENADOR_DEL_GASTO',
        })
        .expect(status);

      expect(res.body).toEqual(esperado);
      expect(escritura.isDone()).toBe(false);
    });

    it('propaga tal cual el error del CRUD al consultar el estado actual', async () => {
      nock(CRUD)
        .get('/contratos-generales/42')
        .reply(200, { Status: '200', Data: contrato })
        .get('/estados-contrato/')
        .query(consultaEstadoActual)
        .reply(500, errorCrud(500));
      const escritura = sinEscribir();
      tokenConRoles([cambio.usuario_rol]);

      const res = await request(app.getHttpServer())
        .post(RUTA)
        .set('Authorization', TOKEN)
        .send(cambio)
        .expect(500);

      expect(res.body).toEqual(errorCrud(500));
      expect(escritura.isDone()).toBe(false);
    });

    it('propaga tal cual un 403 del CRUD al registrar una transición permitida', async () => {
      const aprobar = {
        ...cambio,
        estado_parametro_id: POR_SUSCRIBIR,
        estado_interno_parametro_id: APROBADO_JEFE,
      };
      nock(CRUD)
        .get('/contratos-generales/42')
        .reply(200, { Status: '200', Data: contrato })
        .get('/estados-contrato/')
        .query(consultaEstadoActual)
        .reply(200, estadoActual(EN_REVISION_JEFE))
        .post('/estados-contrato/')
        .reply(403, errorCrud(403));
      tokenConRoles([aprobar.usuario_rol]);

      const res = await request(app.getHttpServer())
        .post(RUTA)
        .set('Authorization', TOKEN)
        .send(aprobar)
        .expect(403);

      expect(res.body).toEqual(errorCrud(403));
    });

    it('422 si la unidad ejecutora no tiene flujo de aprobación', async () => {
      nock(CRUD)
        .get('/contratos-generales/42')
        .reply(200, {
          Status: '200',
          Data: { ...contrato, unidad_ejecutora_id: 6820 },
        })
        .get('/estados-contrato/')
        .query(true)
        .reply(200, estadoActual(APROBADO_JEFE));
      const escritura = sinEscribir();
      tokenConRoles([cambio.usuario_rol]);

      await request(app.getHttpServer())
        .post(RUTA)
        .set('Authorization', TOKEN)
        .send(cambio)
        .expect(422);

      expect(escritura.isDone()).toBe(false);
    });
  });

  describe('contrato_id', () => {
    const crudSinLlamar = () =>
      nock(CRUD)
        .get(/.*/)
        .reply(200, { Data: contrato })
        .post(/.*/)
        .reply(201, { Data: { id: 1 } });

    const cuerpoInvalido = {
      Success: false,
      Status: 400,
      Message:
        'El id del contrato es obligatorio y debe ser un entero positivo',
      Data: null,
    };

    it('400: si falta no ejecuta la operación', async () => {
      const crud = crudSinLlamar();

      const res = await request(app.getHttpServer())
        .post('/contratos-generales/estados')
        .send(cambio)
        .expect(400);

      expect(res.body).toEqual(cuerpoInvalido);
      expect(crud.isDone()).toBe(false);
    });

    it.each([
      '',
      'abc',
      '1.5',
      '0x10',
      '1e3',
      '%201',
      '0',
      '-1',
      '2147483648',
      '42&contrato_id=43',
    ])('400: %p no es válido y no ejecuta la operación', async (valor) => {
      const crud = crudSinLlamar();

      const res = await request(app.getHttpServer())
        .post(`/contratos-generales/estados?contrato_id=${valor}`)
        .send(cambio)
        .expect(400);

      expect(res.body).toEqual(cuerpoInvalido);
      expect(crud.isDone()).toBe(false);
    });

    it('400: el nombre con guion (contrato-id) no se acepta', async () => {
      const crud = crudSinLlamar();

      const res = await request(app.getHttpServer())
        .post('/contratos-generales/estados?contrato-id=42')
        .send(cambio)
        .expect(400);

      expect(res.body).toEqual(cuerpoInvalido);
      expect(crud.isDone()).toBe(false);
    });

    it('404: la ruta anterior con el id en el path ya no existe', async () => {
      const crud = crudSinLlamar();

      await request(app.getHttpServer())
        .post('/contratos-generales/42/estados')
        .send(cambio)
        .expect(404);

      expect(crud.isDone()).toBe(false);
    });
  });
});
