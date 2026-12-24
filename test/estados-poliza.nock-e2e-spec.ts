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
import {
  ENTORNO_POLIZAS_PRUEBA,
  entornoSin,
  ROL_SUPERVISOR_PRUEBA,
  TIPO_ACTA_PRUEBA,
} from './utils/entorno-polizas';

// e2e sin red real (#447): controladores, servicio, validación y axios reales;
// gestion_contractual_crud en memoria detrás de nock, y WSO2 y autenticacion_mid simulados.
const CRUD = 'http://crud.test/v1';

const RECTORIA = environment.UNIDADES_EJECUTORAS.RECTORIA;
const IDEXUD = environment.UNIDADES_EJECUTORAS.IDEXUD;
const MINUTA_APROBADA = environment.ESTADOS_INTERNOS.MINUTA_APROBADA;
const BORRADOR = environment.ESTADOS_INTERNOS.BORRADOR;
const ABOGADO = 'ABOGADO_CONTRATACION_RECTOR';
const JEFE = 'JEFE_CONTRATACION_RECTOR';
const ABOGADO_IDEXUD = 'ABOGADO_CONTRATACION_IDEXUD';

const ROLES_POR_TOKEN: Record<string, string[]> = {
  abogado: [ABOGADO],
  jefe: [JEFE],
  supervisor: [ROL_SUPERVISOR_PRUEBA],
  'supervisor-2': [ROL_SUPERVISOR_PRUEBA],
  'abogado-idexud': [ABOGADO_IDEXUD],
};

// Documentos ficticios que autenticacion_mid devuelve por token.
const DOCUMENTO_POR_TOKEN: Record<string, string> = {
  supervisor: '1000000001',
  'supervisor-2': '1000000002',
};

const CONTRATO = 42;
const CONTRATO_IDEXUD = 43;
const CONTRATO_BORRADOR = 44;

const abogado = { usuario_id: 7, usuario_rol: ABOGADO };
const jefe = { usuario_id: 8, usuario_rol: JEFE };
const supervisor = { usuario_id: 9, usuario_rol: ROL_SUPERVISOR_PRUEBA };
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

  async function iniciar(
    variables: Record<string, string> = ENTORNO_POLIZAS_PRUEBA,
  ) {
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

  async function reiniciar(variables: Record<string, string>) {
    await app.close();
    await iniciar(variables);
  }

  beforeEach(async () => {
    crud = new CrudPolizasEnMemoria()
      .conContrato(CONTRATO, RECTORIA, MINUTA_APROBADA)
      .conContrato(CONTRATO_IDEXUD, IDEXUD, BORRADOR)
      .conContrato(CONTRATO_BORRADOR, RECTORIA, BORRADOR)
      // Contrato con dos supervisores: el principal es el de menor id.
      .conSupervisor(CONTRATO, 1000000001)
      .conSupervisor(CONTRATO, 1000000002);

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
        {
          role: ROLES_POR_TOKEN[body.user] ?? [],
          documento: DOCUMENTO_POR_TOKEN[body.user],
        },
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
      fecha_aprobacion: '2026-12-20',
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
  const registrarActa = (polizaId: number, n = 1) =>
    evento(
      polizaId,
      { evento: 'registrar-acta', ...abogado, documento: acta(n) },
      'abogado',
    );
  const enviar = (polizaId: number) =>
    evento(polizaId, { evento: 'enviar-a-jefe', ...abogado }, 'abogado');
  /** Envío al jefe desde RECHAZADA, con el acta corregida y firmada. */
  const reenviar = (polizaId: number, n: number) =>
    evento(
      polizaId,
      { evento: 'enviar-a-jefe', ...abogado, documento: acta(n) },
      'abogado',
    );
  const aprobarJefe = (polizaId: number, n = 2, conDocumento = true) =>
    evento(
      polizaId,
      {
        evento: 'aprobar',
        ...jefe,
        ...(conDocumento && { documento: acta(n) }),
      },
      'jefe',
    );
  const rechazar = (polizaId: number) =>
    evento(
      polizaId,
      { evento: 'rechazar', ...jefe, motivo: 'Corregir el valor asegurado' },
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
      .send({ numero_poliza: 'P-2', ...abogado, ...body });
  const nuevaPoliza = async () =>
    (await crearPoliza().expect(201)).body.Data.id as number;
  const estadoActual = async (polizaId: number) =>
    (await consultar(polizaId).expect(200)).body.Data.estado.codigo;

  it('recorrido completo con rechazo del jefe y reenvío, hasta la aprobación del supervisor principal', async () => {
    const creada = await crearPoliza().expect(201);
    const id = creada.body.Data.id;
    expect(creada.body).toMatchObject({
      Success: true,
      Status: 201,
      Data: {
        contrato_general_id: CONTRATO,
        fecha_aprobacion: '2026-12-20',
        estado: { codigo: 'POR_REGISTRAR_ACTA', estado_parametro_id: 90000 },
      },
    });
    expect((await consultar(id).expect(200)).body.Data.acciones).toEqual([
      {
        evento: 'registrar-acta',
        actividad: expect.any(String),
        actor: 'abogado',
        rol: ABOGADO,
        destino: 'REGISTRADA',
        requiere_motivo: false,
        requiere_documento: true,
      },
    ]);

    const registrada = await registrarActa(id, 1).expect(201);
    expect(registrada.body.Data.acta).toMatchObject({
      entidad_tipo: 'poliza',
      entidad_id: id,
      tipo_documento_id: TIPO_ACTA_PRUEBA,
      usuario_id: 7,
      usuario_rol: ABOGADO,
    });
    await enviar(id).expect(201);
    await actualizar(id).expect(409);

    await rechazar(id).expect(201);
    // Se mantiene en RECHAZADA hasta que se envía de nuevo con el acta corregida.
    expect((await consultar(id).expect(200)).body.Data.acciones).toEqual([
      {
        evento: 'enviar-a-jefe',
        actividad: 'Cargar acta corregida y enviar al jefe',
        actor: 'abogado',
        rol: ABOGADO,
        destino: 'EN_REVISION_JEFE',
        requiere_motivo: false,
        requiere_documento: true,
      },
    ]);
    await registrarActa(id, 2).expect(409);
    const sinActa = await enviar(id).expect(400);
    expect(sinActa.body.Message).toContain('documento es obligatorio');
    await reenviar(id, 2).expect(201);

    const aprobada = await aprobarJefe(id, 3).expect(201);
    expect(aprobada.body.Data.estados.map((e) => e.codigo)).toEqual([
      'ACTA_APROBADA_JEFE',
      'EN_REVISION_SUPERVISOR',
    ]);

    const { body } = await consultar(id, 'jefe').expect(200);
    expect(body.Data).toMatchObject({
      flujo: true,
      estado: { codigo: 'EN_REVISION_SUPERVISOR' },
      acta: { documento_id: 170503, usuario_rol: JEFE },
      acciones: [],
    });
    expect(
      body.Data.historial.map((e) => [e.codigo, e.usuario_rol, e.motivo]),
    ).toEqual([
      ['POR_REGISTRAR_ACTA', ABOGADO, null],
      ['REGISTRADA', ABOGADO, null],
      ['EN_REVISION_JEFE', ABOGADO, null],
      ['RECHAZADA', JEFE, 'Corregir el valor asegurado'],
      ['EN_REVISION_JEFE', ABOGADO, null],
      ['ACTA_APROBADA_JEFE', JEFE, null],
      ['EN_REVISION_SUPERVISOR', JEFE, null],
    ]);
    expect(
      crud.documentos.filter((d) => d.activo).map((d) => d.documento_id),
    ).toEqual([170503]);

    const paraSupervisor = await consultar(id, 'supervisor').expect(200);
    expect(
      paraSupervisor.body.Data.acciones.map((a) => [a.evento, a.rol]),
    ).toEqual([
      ['aprobar', ROL_SUPERVISOR_PRUEBA],
      ['rechazar', ROL_SUPERVISOR_PRUEBA],
    ]);
    const final = await evento(
      id,
      { evento: 'aprobar', ...supervisor },
      'supervisor',
    ).expect(201);
    expect(final.body.Data.estado).toMatchObject({
      codigo: 'ACTA_APROBADA_SUPERVISOR',
      usuario_rol: ROL_SUPERVISOR_PRUEBA,
    });
    expect(
      (await consultar(id, 'supervisor').expect(200)).body.Data.acciones,
    ).toEqual([]);
    await actualizar(id).expect(409);
  });

  it('supervisor: solo el principal (menor id) aprueba o rechaza; el rechazo vuelve al abogado', async () => {
    const id = await nuevaPoliza();
    await registrarActa(id).expect(201);
    await enviar(id).expect(201);
    await aprobarJefe(id).expect(201);

    expect(
      (await consultar(id, 'supervisor-2').expect(200)).body.Data.acciones,
    ).toEqual([]);
    const ajeno = await evento(
      id,
      { evento: 'aprobar', ...supervisor },
      'supervisor-2',
    ).expect(403);
    expect(ajeno.body.Message).toContain('supervisor principal');

    const rechazada = await evento(
      id,
      { evento: 'rechazar', ...supervisor, motivo: 'Falta la firma del jefe' },
      'supervisor',
    ).expect(201);
    expect(rechazada.body.Data.estado).toMatchObject({
      codigo: 'RECHAZADA',
      motivo: 'Falta la firma del jefe',
    });
    crud.supervisores.forEach((s) => (s.activo = false));
    await reenviar(id, 4).expect(201);
    await aprobarJefe(id, 5).expect(201);
    const sinSupervisor = await evento(
      id,
      { evento: 'aprobar', ...supervisor },
      'supervisor',
    ).expect(422);
    expect(sinSupervisor.body.Message).toContain(
      'no tiene un supervisor activo',
    );

    crud.supervisores.forEach((s) => (s.activo = true));
    // Falla persistente: el cliente del CRUD reintenta las consultas.
    crud.fallar({ metodo: 'get', recurso: 'supervisores', status: 500 });
    await evento(id, { evento: 'aprobar', ...supervisor }, 'supervisor').expect(
      502,
    );
    const conAviso = await consultar(id, 'supervisor').expect(200);
    expect(conAviso.body.Data.acciones).toEqual([]);
    expect(conAviso.body.Data.aviso).toContain('supervisores');
    crud.fallas = [];

    await reiniciar(entornoSin('POLIZA_ROL_SUPERVISOR'));
    const sinRol = await evento(
      id,
      { evento: 'aprobar', ...supervisor },
      'supervisor',
    ).expect(403);
    expect(sinRol.body).toEqual({
      Success: false,
      Status: 403,
      Message: 'La aprobación del supervisor aún no está habilitada',
      Data: null,
    });
    const deshabilitado = await consultar(id, 'supervisor').expect(200);
    expect(deshabilitado.body.Data).toMatchObject({
      estado: { codigo: 'EN_REVISION_SUPERVISOR' },
      acciones: [],
    });
    expect(deshabilitado.body.Data).not.toHaveProperty('aviso');
    await aprobarJefe(id).expect(409);
    // Los reintentos del cliente del CRUD ante la falla simulada toman varios segundos.
  }, 30000);

  it('PUT en REGISTRADA: vuelve a POR_REGISTRAR_ACTA y desactiva el acta', async () => {
    const id = await nuevaPoliza();
    await registrarActa(id).expect(201);
    const res = await actualizar(id, { numero_poliza: 'P-7' }).expect(200);
    expect(res.body.Data).toMatchObject({
      numero_poliza: 'P-7',
      acta_desactualizada: true,
      estado: { codigo: 'POR_REGISTRAR_ACTA' },
    });
    expect(crud.documentos.filter((d) => d.activo)).toEqual([]);
    await enviar(id).expect(409);
    await actualizar(id, { usuario_id: undefined }).expect(200);
    await registrarActa(id, 2).expect(201);
    await actualizar(id, { usuario_id: undefined }).expect(400);
  });

  it('aprobar del jefe: si falla la segunda escritura responde 502 y el reintento completa solo lo que falta', async () => {
    const id = await nuevaPoliza();
    await registrarActa(id, 1).expect(201);
    await enviar(id).expect(201);
    crud.fallar({
      metodo: 'post',
      recurso: 'estados-poliza',
      saltar: 1,
      veces: 1,
    });

    const fallida = await aprobarJefe(id, 2).expect(502);
    expect(fallida.body.Data).toMatchObject({
      estado: 'ACTA_APROBADA_JEFE',
      pendiente: 'EN_REVISION_SUPERVISOR',
    });
    expect(await estadoActual(id)).toBe('ACTA_APROBADA_JEFE');
    await actualizar(id).expect(409);

    crud.llamadas.length = 0;
    const completada = await aprobarJefe(id, 2).expect(201);
    expect(completada.body.Data.estados.map((e) => e.codigo)).toEqual([
      'EN_REVISION_SUPERVISOR',
    ]);
    expect(crud.escrituras()).toEqual(['POST estados-poliza']);
    expect(crud.documentos.filter((d) => d.activo)).toHaveLength(1);
    expect(
      crud.estadosPoliza.filter((e) => e.estado_parametro_id === 90003),
    ).toHaveLength(1);
  });

  it('póliza anterior sin estado: POR_REGISTRAR_ACTA si es de Rectoría con el contrato en 6817', async () => {
    crud.conPoliza(600, CONTRATO).conPoliza(601, CONTRATO_BORRADOR);
    const { body } = await consultar(600).expect(200);
    expect(body.Data).toMatchObject({
      estado: { codigo: 'POR_REGISTRAR_ACTA', inferido: true },
      historial: [],
    });
    await actualizar(600).expect(200);
    await registrarActa(600).expect(201);

    expect((await consultar(601).expect(200)).body.Data.estado).toBeNull();
    await registrarActa(601).expect(409);
    await actualizar(601).expect(409);
  });

  it('IDEXUD: POST y PUT sin estados ni variables; eventos en 422', async () => {
    await reiniciar({});
    const creada = await crearPoliza(
      { contrato_general_id: CONTRATO_IDEXUD, usuario_rol: ABOGADO_IDEXUD },
      'abogado-idexud',
    ).expect(201);
    expect(creada.body.Data.estado).toBeNull();
    const id = creada.body.Data.id;
    await actualizar(
      id,
      { usuario_rol: ABOGADO_IDEXUD },
      'abogado-idexud',
    ).expect(200);
    await crearPoliza(
      { contrato_general_id: CONTRATO_IDEXUD, usuario_rol: ABOGADO_IDEXUD },
      '',
    ).expect(401);
    await crearPoliza(
      { contrato_general_id: CONTRATO_IDEXUD },
      'abogado',
    ).expect(403);
    await evento(
      id,
      {
        evento: 'registrar-acta',
        ...abogado,
        usuario_rol: ABOGADO_IDEXUD,
        documento: acta(1),
      },
      'abogado-idexud',
    ).expect(422);
    expect(
      (await consultar(id, 'abogado-idexud').expect(200)).body.Data,
    ).toMatchObject({
      flujo: false,
      estado: null,
    });
    expect(crud.estadosPoliza).toEqual([]);
  });

  describe('400: cuerpo inválido', () => {
    it.each([
      [
        'registrar no se acepta',
        { evento: 'registrar', ...abogado },
        'registrar ocurre en POST /polizas',
      ],
      [
        'devolver ya no existe',
        { evento: 'devolver', ...jefe, motivo: 'x' },
        'evento debe ser',
      ],
      [
        'rechazar sin motivo',
        { evento: 'rechazar', ...jefe },
        'motivo es obligatorio',
      ],
      [
        'motivo de más de 250',
        { evento: 'rechazar', ...jefe, motivo: 'x'.repeat(251) },
        'motivo',
      ],
      [
        'registrar-acta sin documento',
        { evento: 'registrar-acta', ...abogado },
        'documento es obligatorio',
      ],
      [
        'rechazar con documento',
        { evento: 'rechazar', ...jefe, motivo: 'x', documento: acta(1) },
        'documento no aplica',
      ],
      [
        'documento sin enlace',
        {
          evento: 'registrar-acta',
          ...abogado,
          documento: { documento_id: 1 },
        },
        'documento_enlace',
      ],
      [
        'enlace de más de 50',
        {
          evento: 'registrar-acta',
          ...abogado,
          documento: { documento_id: 1, documento_enlace: 'e'.repeat(51) },
        },
        'documento_enlace',
      ],
      [
        'campo no permitido',
        { evento: 'rechazar', ...jefe, motivo: 'x', estado_parametro_id: 1 },
        'estado_parametro_id',
      ],
      [
        'sin usuario_id',
        { evento: 'rechazar', usuario_rol: JEFE, motivo: 'x' },
        'usuario_id',
      ],
    ])('%s', async (_caso, cambio, texto) => {
      const id = await nuevaPoliza();
      const res = await evento(id, cambio, 'jefe').expect(400);
      expect(JSON.stringify(res.body.message ?? res.body.Message)).toContain(
        texto,
      );
    });

    it('enviar-a-jefe desde REGISTRADA con documento', async () => {
      const id = await nuevaPoliza();
      await registrarActa(id).expect(201);
      const res = await evento(
        id,
        { evento: 'enviar-a-jefe', ...abogado, documento: acta(2) },
        'abogado',
      ).expect(400);
      expect(res.body.Message).toContain('documento no aplica');
      expect(await estadoActual(id)).toBe('REGISTRADA');
    });

    it('aprobar del jefe sin documento', async () => {
      const id = await nuevaPoliza();
      await registrarActa(id).expect(201);
      await enviar(id).expect(201);
      const res = await aprobarJefe(id, 2, false).expect(400);
      expect(res.body.Message).toContain('documento es obligatorio');
    });

    it('poliza_id inválido no llega al CRUD', async () => {
      await evento(
        'abc',
        { evento: 'rechazar', ...jefe, motivo: 'x' },
        'jefe',
      ).expect(400);
      await consultar('0').expect(400);
      expect(crud.llamadas).toEqual([]);
    });
  });

  it('401: sin token o con token inválido no escribe', async () => {
    crud.conPoliza(500, CONTRATO);
    await crearPoliza({}, '').expect(401);
    await crearPoliza({}, 'vencido').expect(401);
    await evento(500, {
      evento: 'registrar-acta',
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

  it('403: rol ajeno al token, rol sin la transición y unidad ajena', async () => {
    const id = await nuevaPoliza();
    await evento(
      id,
      { evento: 'registrar-acta', ...abogado, documento: acta(1) },
      'jefe',
    ).expect(403);
    await evento(
      id,
      { evento: 'registrar-acta', ...jefe, documento: acta(1) },
      'jefe',
    ).expect(403);
    await evento(
      id,
      {
        evento: 'registrar-acta',
        usuario_id: 9,
        usuario_rol: ABOGADO_IDEXUD,
        documento: acta(1),
      },
      'abogado-idexud',
    ).expect(403);
    await crearPoliza(jefe, 'jefe').expect(403);
    await actualizar(id, { usuario_rol: JEFE }, 'jefe').expect(403);
    expect(crud.estadosPoliza).toHaveLength(1);
  });

  it('409: acciones repetidas o fuera de turno', async () => {
    const id = await nuevaPoliza();
    await enviar(id).expect(409);
    await registrarActa(id, 1).expect(201);
    await registrarActa(id, 2).expect(409);
    await enviar(id).expect(201);
    await enviar(id).expect(409);
    await rechazar(id).expect(201);
    const res = await rechazar(id).expect(409);
    expect(res.body.Message).toContain('RECHAZADA');
  });

  it('422 si el contrato de Rectoría no está en MINUTA_APROBADA', async () => {
    const res = await crearPoliza({
      contrato_general_id: CONTRATO_BORRADOR,
    }).expect(422);
    expect(res.body.Message).toContain('MINUTA_APROBADA');
    expect(crud.escrituras()).toEqual([]);
  });

  it('404 si la póliza no existe', async () => {
    await consultar(999).expect(404);
    await registrarActa(999).expect(404);
    await actualizar(999).expect(404);
  });

  it('500: ids sin configurar en Rectoría', async () => {
    await reiniciar(entornoSin('POLIZA_ESTADO_RECHAZADA_ID'));
    const res = await crearPoliza().expect(500);
    expect(res.body.Message).toContain('POLIZA_ESTADO_RECHAZADA_ID');
    expect(crud.escrituras()).toEqual([]);
    await reiniciar(entornoSin('POLIZA_TIPO_DOCUMENTO_ACTA_ID'));
    const id = await nuevaPoliza();
    const sinTipo = await registrarActa(id).expect(500);
    expect(sinTipo.body.Message).toContain('POLIZA_TIPO_DOCUMENTO_ACTA_ID');
  });

  describe('fallo del CRUD en cada escritura', () => {
    it('al crear la póliza y al registrar POR_REGISTRAR_ACTA', async () => {
      crud.fallar({
        metodo: 'post',
        recurso: 'polizas',
        status: 500,
        veces: 1,
      });
      await crearPoliza().expect(502);
      crud.fallar({
        metodo: 'post',
        recurso: 'estados-poliza',
        status: 500,
        veces: 1,
      });
      const res = await crearPoliza().expect(502);
      expect(res.body.Data.poliza_desactivada).toBe(true);
      await consultar(res.body.Data.poliza_id).expect(404);
    });

    it('al registrar el acta y al registrar REGISTRADA', async () => {
      const id = await nuevaPoliza();
      crud.fallar({
        metodo: 'post',
        recurso: 'documentos-contratos',
        status: 500,
        veces: 1,
      });
      await registrarActa(id).expect(502);
      crud.fallar({
        metodo: 'post',
        recurso: 'estados-poliza',
        status: 500,
        veces: 1,
      });
      const res = await registrarActa(id).expect(502);
      expect(res.body.Data.acta_desactivada).toBe(true);
      expect(await estadoActual(id)).toBe('POR_REGISTRAR_ACTA');
      expect(crud.documentos.filter((d) => d.activo)).toEqual([]);
    });

    it('al editar en REGISTRADA: estado, PUT y desactivar el acta', async () => {
      const id = await nuevaPoliza();
      await registrarActa(id).expect(201);
      crud.fallar({
        metodo: 'post',
        recurso: 'estados-poliza',
        status: 500,
        veces: 1,
      });
      await actualizar(id, { numero_poliza: 'P-8' }).expect(502);
      expect(await estadoActual(id)).toBe('REGISTRADA');
      crud
        .fallar({ metodo: 'put', recurso: 'polizas', status: 500, veces: 1 })
        .fallar({
          metodo: 'delete',
          recurso: 'estados-poliza',
          status: 500,
          veces: 1,
        });
      const sinRevertir = await actualizar(id, { numero_poliza: 'P-8' }).expect(
        502,
      );
      expect(sinRevertir.body.Data).toMatchObject({
        estado: 'POR_REGISTRAR_ACTA',
        poliza_actualizada: false,
      });
      expect(crud.polizas.get(id).numero_poliza).toBe('P-1');
      await registrarActa(id, 2).expect(201);
      crud.fallar({
        metodo: 'delete',
        recurso: 'documentos-contratos',
        status: 500,
        veces: 1,
      });
      const parcial = await actualizar(id, { numero_poliza: 'P-8' }).expect(
        200,
      );
      expect(parcial.body.Data.actas_sin_desactivar).toHaveLength(1);
      expect(await estadoActual(id)).toBe('POR_REGISTRAR_ACTA');
    });

    it('al desactivar el acta anterior: 201 con actas_sin_desactivar', async () => {
      const id = await nuevaPoliza();
      await registrarActa(id, 1).expect(201);
      await enviar(id).expect(201);
      crud.fallar({
        metodo: 'delete',
        recurso: 'documentos-contratos',
        status: 500,
        veces: 1,
      });
      const res = await aprobarJefe(id, 2).expect(201);
      expect(res.body.Data.actas_sin_desactivar).toHaveLength(1);
      expect(res.body.Data.estado.codigo).toBe('EN_REVISION_SUPERVISOR');
    });

    it('al enviar, al rechazar y al actualizar', async () => {
      const id = await nuevaPoliza();
      await registrarActa(id).expect(201);
      crud.fallar({
        metodo: 'post',
        recurso: 'estados-poliza',
        status: 500,
        veces: 1,
      });
      await enviar(id).expect(502);
      expect(await estadoActual(id)).toBe('REGISTRADA');
      crud.fallar({ metodo: 'put', recurso: 'polizas', status: 500, veces: 1 });
      await actualizar(id).expect(502);
      crud.fallar({ metodo: 'put', recurso: 'polizas', status: 400, veces: 1 });
      await actualizar(id).expect(400);
      // El PUT fallido no dejó la póliza en POR_REGISTRAR_ACTA: se puede enviar.
      expect(await estadoActual(id)).toBe('REGISTRADA');
      await enviar(id).expect(201);
      crud.fallar({
        metodo: 'post',
        recurso: 'estados-poliza',
        status: 500,
        veces: 1,
      });
      await rechazar(id).expect(502);
      expect(await estadoActual(id)).toBe('EN_REVISION_JEFE');
    });
  });
});
