import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import request from 'supertest';
import nock from 'nock';
import { PolizasModule } from '../src/polizas/polizas.module';
import { environment } from '../src/environments/environment';
import {
  CrudPolizasEnMemoria,
  MetodoCrud,
} from './utils/crud-polizas-en-memoria';

// e2e sin red real (#447): controladores, servicio, validación y axios reales;
// gestion_contractual_crud en memoria detrás de nock, y WSO2 y autenticacion_mid simulados.
const CRUD = 'http://crud.test/v1';

// Ids ficticios: los estados de la póliza y el tipo del acta aún no existen en Parámetros.
const IDS = {
  POLIZA_ESTADO_REGISTRADA_ID: '90001',
  POLIZA_ESTADO_EN_REVISION_JEFE_ID: '90002',
  POLIZA_ESTADO_DEVUELTA_ID: '90003',
  POLIZA_TIPO_DOCUMENTO_ACTA_ID: '90010',
};

// Variables de IDS sin la indicada.
const sin = (variable: keyof typeof IDS): Record<string, string> =>
  Object.fromEntries(Object.entries(IDS).filter(([k]) => k !== variable));

const RECTORIA = environment.UNIDADES_EJECUTORAS.RECTORIA;
const IDEXUD = environment.UNIDADES_EJECUTORAS.IDEXUD;
const MINUTA_APROBADA = environment.ESTADOS_INTERNOS.MINUTA_APROBADA;
const ABOGADO = 'ABOGADO_CONTRATACION_RECTOR';
const JEFE = 'JEFE_CONTRATACION_RECTOR';

const ROLES_POR_TOKEN: Record<string, string[]> = {
  abogado: [ABOGADO],
  jefe: [JEFE],
  'abogado-idexud': ['ABOGADO_CONTRATACION_IDEXUD'],
};

const CONTRATO = 42;
const CONTRATO_BORRADOR = 44;

const abogado = { usuario_id: 7, usuario_rol: ABOGADO };
const jefe = { usuario_id: 8, usuario_rol: JEFE };
const acta = (n: number) => ({
  documento_id: 170500 + n,
  documento_enlace: `enlace-${n}`,
});

describe('Estados de póliza (#447, e2e con nock)', () => {
  let app: INestApplication;
  let crud: CrudPolizasEnMemoria;

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect('127.0.0.1');
  });

  afterAll(() => {
    nock.enableNetConnect();
  });

  async function iniciar(variables: Record<string, string> = IDS) {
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
              WSO2_OAUTH_SERVICE: 'http://wso2.test/oauth2',
              AUTENTICACION_MID_SERVICE: 'http://authmid.test/v1',
              ...variables,
            }),
          ],
        }),
        PolizasModule,
      ],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
  }

  beforeEach(async () => {
    crud = new CrudPolizasEnMemoria()
      .conContrato(CONTRATO, RECTORIA, MINUTA_APROBADA)
      .conContrato(
        CONTRATO_BORRADOR,
        RECTORIA,
        environment.ESTADOS_INTERNOS.BORRADOR,
      );

    (['get', 'post', 'put', 'delete'] as MetodoCrud[]).forEach((metodo) =>
      nock('http://crud.test')
        .persist()
        .intercept(/^\/v1\//, metodo.toUpperCase())
        .reply((uri, body) => {
          const url = new URL(uri, 'http://crud.test');
          const params = Object.fromEntries(url.searchParams.entries());
          const cuerpo =
            typeof body === 'string' && body ? JSON.parse(body) : body;
          const { status, body: respuesta } = crud.responder(
            metodo,
            url.pathname,
            params,
            cuerpo,
          );
          return [status, respuesta];
        }),
    );

    nock('http://wso2.test')
      .persist()
      .get('/oauth2/userinfo')
      .reply(function () {
        const token = String(this.req.headers.authorization).replace(
          /^Bearer /,
          '',
        );
        return ROLES_POR_TOKEN[token] ? [200, { email: token }] : [401, {}];
      });
    nock('http://authmid.test')
      .persist()
      .post('/v1/token/userRol')
      .reply((_uri, body: any) => [
        200,
        { role: ROLES_POR_TOKEN[body.user] ?? [] },
      ]);

    await iniciar();
  });

  afterEach(async () => {
    nock.cleanAll();
    await app.close();
  });

  const servidor = () => app.getHttpServer();
  const crearPoliza = (body: any = {}, token = 'abogado') => {
    const peticion = request(servidor()).post('/polizas');
    if (token) peticion.set('Authorization', `Bearer ${token}`);
    return peticion.send({
      contrato_general_id: CONTRATO,
      numero_poliza: 'P-1',
      ...abogado,
      ...body,
    });
  };
  const evento = (polizaId: number | string, cambio: any, token?: string) => {
    const peticion = request(servidor())
      .post('/polizas/estados')
      .query({ poliza_id: polizaId });
    if (token) peticion.set('Authorization', `Bearer ${token}`);
    return peticion.send(cambio);
  };
  const enviar = (polizaId: number, n = 1) =>
    evento(
      polizaId,
      { evento: 'enviar-a-jefe', ...abogado, documento: acta(n) },
      'abogado',
    );
  const devolver = (polizaId: number) =>
    evento(
      polizaId,
      { evento: 'devolver', ...jefe, motivo: 'Corregir el valor asegurado' },
      'jefe',
    );
  const consultar = (polizaId: number | string, token = 'abogado') =>
    request(servidor())
      .get('/polizas/estados')
      .query({ poliza_id: polizaId })
      .set('Authorization', `Bearer ${token}`);
  const actualizar = (polizaId: number, body: any = {}, token = 'abogado') =>
    request(servidor())
      .put(`/polizas/${polizaId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ numero_poliza: 'P-2', usuario_rol: ABOGADO, ...body });
  const nuevaPoliza = async () =>
    (await crearPoliza().expect(201)).body.Data.id as number;

  it('recorrido registrar → enviar → devolver → reenviar, con acciones según el rol', async () => {
    const creada = await crearPoliza().expect(201);
    const id = creada.body.Data.id;
    expect(creada.body).toMatchObject({
      Success: true,
      Status: 201,
      Data: {
        contrato_general_id: CONTRATO,
        estado: { codigo: 'REGISTRADA', estado_parametro_id: 90001 },
      },
    });

    expect((await consultar(id).expect(200)).body.Data.acciones).toEqual([
      {
        evento: 'enviar-a-jefe',
        actividad: expect.any(String),
        destino: 'EN_REVISION_JEFE',
        roles: [ABOGADO],
        requiere_motivo: false,
        requiere_documento: true,
      },
    ]);

    const enviada = await enviar(id, 1).expect(201);
    expect(enviada.body.Data).toMatchObject({
      poliza_id: id,
      evento: 'enviar-a-jefe',
      estado: { codigo: 'EN_REVISION_JEFE' },
      acta: {
        entidad_tipo: 'poliza',
        entidad_id: id,
        tipo_documento_id: 90010,
        usuario_id: 7,
        usuario_rol: ABOGADO,
      },
    });
    await actualizar(id).expect(409);
    expect(
      (await consultar(id, 'jefe').expect(200)).body.Data.acciones.map(
        (a) => a.evento,
      ),
    ).toEqual(['devolver']);

    await devolver(id).expect(201);
    await actualizar(id).expect(200);
    const reenviada = await enviar(id, 2).expect(201);
    expect(reenviada.body.Data.actas_desactivadas).toHaveLength(1);

    const { body } = await consultar(id).expect(200);
    expect(body.Data.estado).toMatchObject({
      codigo: 'EN_REVISION_JEFE',
      usuario_id: 7,
    });
    expect(
      body.Data.historial.map((e) => [e.codigo, e.usuario_rol, e.motivo]),
    ).toEqual([
      ['REGISTRADA', ABOGADO, null],
      ['EN_REVISION_JEFE', ABOGADO, null],
      ['DEVUELTA', JEFE, 'Corregir el valor asegurado'],
      ['EN_REVISION_JEFE', ABOGADO, null],
    ]);
    expect(
      crud.documentos.filter((d) => d.activo).map((d) => d.documento_id),
    ).toEqual([170502]);
  });

  it('GET de una póliza sin estados: 200 con estado null e historial vacío', async () => {
    crud.conPoliza(500, CONTRATO);
    const { body } = await consultar(500).expect(200);
    expect(body.Data).toMatchObject({
      estado: null,
      historial: [],
      acciones: [],
    });
  });

  describe('400: cuerpo inválido', () => {
    it.each([
      [
        'registrar no se acepta',
        { evento: 'registrar', ...abogado },
        'registrar ocurre en POST /polizas',
      ],
      ['evento desconocido', { evento: 'aprobar', ...jefe }, 'evento debe ser'],
      [
        'devolver sin motivo',
        { evento: 'devolver', ...jefe },
        'motivo es obligatorio',
      ],
      [
        'devolver con motivo vacío',
        { evento: 'devolver', ...jefe, motivo: '' },
        'motivo es obligatorio',
      ],
      [
        'motivo de más de 250',
        { evento: 'devolver', ...jefe, motivo: 'x'.repeat(251) },
        'motivo',
      ],
      [
        'enviar sin documento',
        { evento: 'enviar-a-jefe', ...abogado },
        'documento es obligatorio',
      ],
      [
        'documento sin enlace',
        { evento: 'enviar-a-jefe', ...abogado, documento: { documento_id: 1 } },
        'documento_enlace',
      ],
      [
        'enlace de más de 50',
        {
          evento: 'enviar-a-jefe',
          ...abogado,
          documento: { documento_id: 1, documento_enlace: 'e'.repeat(51) },
        },
        'documento_enlace',
      ],
      [
        'campo no permitido',
        { evento: 'devolver', ...jefe, motivo: 'x', estado_parametro_id: 1 },
        'estado_parametro_id',
      ],
      [
        'sin usuario_id',
        { evento: 'devolver', usuario_rol: JEFE, motivo: 'x' },
        'usuario_id',
      ],
    ])('%s', async (_caso, cambio, texto) => {
      const id = await nuevaPoliza();
      const res = await evento(id, cambio, 'jefe').expect(400);
      expect(JSON.stringify(res.body.message ?? res.body.Message)).toContain(
        texto,
      );
    });

    it('poliza_id inválido no llega al CRUD', async () => {
      await evento(
        'abc',
        { evento: 'devolver', ...jefe, motivo: 'x' },
        'jefe',
      ).expect(400);
      await consultar('0').expect(400);
      expect(crud.llamadas).toEqual([]);
    });
  });

  describe('401: token ausente o inválido', () => {
    it('no escribe en el CRUD', async () => {
      crud.conPoliza(500, CONTRATO).conEstadoPoliza(500, 90001);
      await crearPoliza({}, '').expect(401);
      await crearPoliza({}, 'vencido').expect(401);
      await evento(500, {
        evento: 'enviar-a-jefe',
        ...abogado,
        documento: acta(1),
      }).expect(401);
      await request(servidor())
        .get('/polizas/estados')
        .query({ poliza_id: 500 })
        .expect(401);
      await request(servidor())
        .put('/polizas/500')
        .send({ usuario_rol: ABOGADO })
        .expect(401);
      expect(crud.escrituras()).toEqual([]);
    });
  });

  describe('403: rol o unidad no autorizados', () => {
    it('rol que no es del usuario, rol sin la transición y unidad ajena', async () => {
      const id = await nuevaPoliza();
      await evento(
        id,
        { evento: 'enviar-a-jefe', ...abogado, documento: acta(1) },
        'jefe',
      ).expect(403);
      await evento(
        id,
        { evento: 'enviar-a-jefe', ...jefe, documento: acta(1) },
        'jefe',
      ).expect(403);
      await evento(
        id,
        {
          evento: 'enviar-a-jefe',
          usuario_id: 9,
          usuario_rol: 'ABOGADO_CONTRATACION_IDEXUD',
          documento: acta(1),
        },
        'abogado-idexud',
      ).expect(403);
      await crearPoliza(jefe, 'jefe').expect(403);
      await actualizar(id, { usuario_rol: JEFE }, 'jefe').expect(403);
      expect(crud.estadosPoliza).toHaveLength(1);
    });
  });

  describe('409: transición no permitida o repetida', () => {
    it('enviar dos veces y devolver dos veces', async () => {
      const id = await nuevaPoliza();
      await devolver(id).expect(409);
      await enviar(id, 1).expect(201);
      await enviar(id, 2).expect(409);
      await devolver(id).expect(201);
      const res = await devolver(id).expect(409);
      expect(res.body.Message).toContain('DEVUELTA');
    });
  });

  it('422 si el contrato no está en MINUTA_APROBADA o es de una unidad sin el flujo', async () => {
    const res = await crearPoliza({
      contrato_general_id: CONTRATO_BORRADOR,
    }).expect(422);
    expect(res.body.Message).toContain('MINUTA_APROBADA');
    crud.conContrato(43, IDEXUD, MINUTA_APROBADA);
    await crearPoliza(
      { contrato_general_id: 43, usuario_rol: 'ABOGADO_CONTRATACION_IDEXUD' },
      'abogado-idexud',
    ).expect(422);
    expect(crud.escrituras()).toEqual([]);
  });

  it('404 si la póliza no existe', async () => {
    await consultar(999).expect(404);
    await enviar(999).expect(404);
    await actualizar(999).expect(404);
  });

  describe('500: ids sin configurar', () => {
    it('indica la variable y no escribe', async () => {
      await app.close();
      const incompletas = sin('POLIZA_ESTADO_DEVUELTA_ID');
      await iniciar(incompletas);
      const res = await crearPoliza().expect(500);
      expect(res.body.Message).toContain('POLIZA_ESTADO_DEVUELTA_ID');
      crud.conPoliza(500, CONTRATO);
      await consultar(500).expect(500);
      expect(crud.escrituras()).toEqual([]);
    });

    it('enviar al jefe sin tipo de acta configurado', async () => {
      await app.close();
      const sinTipo = sin('POLIZA_TIPO_DOCUMENTO_ACTA_ID');
      await iniciar(sinTipo);
      const id = await nuevaPoliza();
      const res = await enviar(id).expect(500);
      expect(res.body.Message).toContain('POLIZA_TIPO_DOCUMENTO_ACTA_ID');
    });
  });

  describe('fallo del CRUD en cada escritura', () => {
    it('al crear la póliza: 502 sin estado', async () => {
      crud.fallar({ metodo: 'post', recurso: 'polizas', status: 500 });
      await crearPoliza().expect(502);
      expect(crud.escrituras()).toEqual(['POST polizas']);
    });

    it('al registrar REGISTRADA: desactiva la póliza y responde 502', async () => {
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', status: 500 });
      const res = await crearPoliza().expect(502);
      const id = res.body.Data.poliza_id;
      expect(res.body.Data.poliza_desactivada).toBe(true);
      expect(crud.polizas.get(id).activo).toBe(false);
      await consultar(id).expect(404);
    });

    it('al registrar el acta: 502 y la póliza sigue en REGISTRADA', async () => {
      const id = await nuevaPoliza();
      crud.fallar({
        metodo: 'post',
        recurso: 'documentos-contratos',
        status: 500,
      });
      await enviar(id).expect(502);
      expect((await consultar(id)).body.Data.estado.codigo).toBe('REGISTRADA');
    });

    it('al registrar EN_REVISION_JEFE: 502, desactiva el acta nueva', async () => {
      const id = await nuevaPoliza();
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', status: 500 });
      const res = await enviar(id).expect(502);
      expect(res.body.Data).toMatchObject({
        poliza_id: id,
        acta_desactivada: true,
      });
      expect(crud.documentos.filter((d) => d.activo)).toEqual([]);
      expect((await consultar(id)).body.Data.estado.codigo).toBe('REGISTRADA');
    });

    it('al desactivar el acta anterior: 201 en revisión, con actas_sin_desactivar', async () => {
      const id = await nuevaPoliza();
      await enviar(id, 1).expect(201);
      await devolver(id).expect(201);
      crud.fallar({
        metodo: 'delete',
        recurso: 'documentos-contratos',
        status: 500,
      });
      const res = await enviar(id, 2).expect(201);
      expect(res.body.Data.actas_sin_desactivar).toHaveLength(1);
      expect(res.body.Data.estado.codigo).toBe('EN_REVISION_JEFE');
    });

    it('al registrar DEVUELTA: 502 y sigue en revisión', async () => {
      const id = await nuevaPoliza();
      await enviar(id).expect(201);
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', status: 500 });
      await devolver(id).expect(502);
      expect((await consultar(id)).body.Data.estado.codigo).toBe(
        'EN_REVISION_JEFE',
      );
    });

    it('al actualizar la póliza: 502; el 400 del CRUD se propaga', async () => {
      const id = await nuevaPoliza();
      crud.fallar({ metodo: 'put', recurso: 'polizas', status: 500, veces: 1 });
      await actualizar(id).expect(502);
      crud.fallar({ metodo: 'put', recurso: 'polizas', status: 400, veces: 1 });
      await actualizar(id).expect(400);
    });
  });
});
