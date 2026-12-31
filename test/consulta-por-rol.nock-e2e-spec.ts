import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import nock from 'nock';
import request from 'supertest';
import { AppModule } from './../src/app.module';

// El jefe consulta los contratos de su unidad, el abogado los que creó y el proveedor los de su
// documento enviados a firma. AppModule real y servicios externos simulados con nock; el CRUD simulado aplica el query.
const CRUD = 'http://crud.test';
const ENTORNO = {
  GESTION_CONTRACTUAL_CRUD_SERVICE: CRUD,
  PARAMETROS_CRUD_SERVICE: 'http://parametros.test',
  TERCEROS_CRUD_SERVICE: 'http://terceros.test',
  PROVEEDORES_MID_SERVICE: 'http://proveedores.test',
  ORDENADOR_SUPERVISOR_MID_SERVICE: 'http://ordenador.test',
  CARGUE_MASIVO_MID_SERVERLESS: 'http://cargue.test',
  OIKOS_ESPACIOS_FISICOS_SERVICE: 'http://oikos.test',
  WSO2_OAUTH_SERVICE: 'http://wso2.test/oauth2',
  AUTENTICACION_MID_SERVICE: 'http://autenticacion.test',
};

// Tercero 99 y documento 123: el usuario. El 6 no tiene creador guardado.
const CONTRATOS: any[] = [
  { id: 1, unidad: 6818, creador: 99, documento: '555' },
  { id: 2, unidad: 6819, creador: 99, documento: '555' },
  { id: 3, unidad: 6818, creador: 50, documento: '123' },
  { id: 4, unidad: 6819, creador: 50, documento: '1234' },
  { id: 5, unidad: 6819, creador: 99, documento: '123' },
  { id: 6, unidad: 6818, creador: null, documento: '555' },
];

// Contratos del proveedor aún sin número: en IDEXUD se asigna cuando él firma.
const SIN_NUMERO = [
  { id: 7, unidad: 6818, interno: 6799, rol: 'ABOGADO_CONTRATACION_RECTOR' },
  { id: 8, unidad: 6819, interno: 6802, rol: 'SUPERVISOR' },
  { id: 9, unidad: 6819, interno: 6803, rol: 'PROVEEDOR' },
  { id: 10, unidad: 6819, interno: 6803, rol: 'SUPERVISOR' },
  { id: 11, unidad: 6819, interno: 6799, rol: 'ABOGADO_CONTRATACION_IDEXUD' },
].map((c) => ({ ...c, creador: 50, documento: '123', sinNumero: true }));

const JEFE_R = 'JEFE_CONTRATACION_RECTOR';
const JEFE_I = 'JEFE_CONTRATACION_IDEXUD';
const ABOGADO_R = 'ABOGADO_CONTRATACION_RECTOR';
const ABOGADO_I = 'ABOGADO_CONTRATACION_IDEXUD';

describe('consulta de contratos por rol (e2e con nock)', () => {
  let app: INestApplication;
  let consultas: number;
  let contratos: any[];
  const entornoPrevio = { ...process.env };

  beforeAll(async () => {
    Object.assign(process.env, ENTORNO);
    nock.disableNetConnect();
    nock.enableNetConnect('127.0.0.1');
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = modulo.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    consultas = 0;
    contratos = CONTRATOS;
    nock('http://parametros.test')
      .persist()
      .get(/.*/)
      .reply(200, { Success: true, Status: '200', Data: [] });
    nock('http://proveedores.test').persist().get(/.*/).reply(404, {});
    nock('http://terceros.test')
      .persist()
      .get('/v1/tercero/identificacion')
      .query({ query: '123' })
      .reply(200, [{ Tercero: { Id: 99 }, Identificacion: { Numero: '123' } }]);
    nock(CRUD)
      .persist()
      .get('/v1/contratos-generales')
      .query(true)
      .reply((uri) => {
        consultas++;
        const params = new URL(uri, CRUD).searchParams;
        // Como GetFilters del CRUD: si un campo se repite, queda el último.
        const q = Object.fromEntries(
          params
            .get('query')
            .split(',')
            .map((c) => c.split(/:(.*)/s).slice(0, 2)),
        );
        const cumple = (campo: string, valor: unknown) =>
          q[campo] === undefined || q[campo] === String(valor);
        const lista = contratos.filter(
          (c) =>
            cumple('unidad_ejecutora_id', c.unidad) &&
            cumple('usuario_id', c.creador) &&
            cumple('proveedor_numero_documento', c.documento) &&
            cumple('numero_contrato__isnull', Boolean(c.sinNumero)) &&
            cumple('estados.estado_interno_parametro_id', c.interno) &&
            cumple('estados.usuario_rol', c.rol) &&
            cumple('id', c.id),
        );
        const limit = Number(params.get('limit'));
        const offset = Number(params.get('offset') ?? 0);
        return [
          200,
          {
            Success: true,
            Data: lista
              .slice(offset, limit > 0 ? offset + limit : undefined)
              .map((c) => ({
                Id: c.id,
                UnidadEjecutoraId: c.unidad,
                estados: [{ estado_parametro_id: 6773, actual: true }],
              })),
            Metadata: { total: lista.length, limit, offset },
          },
        ];
      });
  });

  afterEach(() => nock.cleanAll());
  afterAll(async () => {
    await app.close();
    nock.enableNetConnect();
    process.env = entornoPrevio;
  });

  const sesion = (role: string[], documento?: string) => {
    nock('http://wso2.test')
      .get('/oauth2/userinfo')
      .reply(200, { email: 'usuario@udistrital.edu.co' });
    nock('http://autenticacion.test')
      .post('/v1/token/userRol')
      .reply(200, { role, documento });
  };
  const consultar = (query = {}, ruta = '/contratos-generales') =>
    request(app.getHttpServer())
      .get(ruta)
      .query(query)
      .set('Authorization', 'Bearer ficticio');
  const ids = (respuesta: any) => respuesta.body.Data.map((c: any) => c.id);

  describe.each(['/contratos-generales', '/contratos-generales/ids/separados'])(
    '%s',
    (ruta) => {
      it.each([
        [[JEFE_R], [1, 3, 6]],
        [[JEFE_I], [2, 4, 5]],
        [[ABOGADO_R], [1, 2, 5]],
        [['PROVEEDOR'], [3, 5]],
        [[JEFE_R, ABOGADO_R], [1, 3, 6]],
        [[JEFE_R, ABOGADO_I], [1, 3, 6, 2, 5]],
        [[JEFE_R, JEFE_I], [1, 3, 6, 2, 4, 5]],
      ])('%j ve %j', async (roles, esperados) => {
        sesion(roles, '123');
        const respuesta = await consultar({}, ruta).expect(200);
        expect(ids(respuesta)).toEqual(esperados);
        expect(respuesta.body.Metadata.total).toBe(esperados.length);
        expect(respuesta.body.Metadata).not.toHaveProperty('conteo_estados');
      });
    },
  );

  it('jefe de una unidad y abogado de la otra: las páginas no repiten ni omiten contratos', async () => {
    const paginas = [];
    for (const offset of [0, 2, 4, 6]) {
      sesion([JEFE_R, ABOGADO_I], '123');
      const respuesta = await consultar({ limit: 2, offset }).expect(200);
      expect(respuesta.body.Metadata).toMatchObject({
        total: 5,
        totalPages: 3,
        hasNextPage: offset < 4,
        hasPreviousPage: offset > 0,
      });
      paginas.push(ids(respuesta));
    }
    expect(paginas).toEqual([[1, 3], [6, 2], [5], []]);
  });

  it('limit 0 trae todos los contratos de los dos roles', async () => {
    sesion([JEFE_R, ABOGADO_I], '123');
    const respuesta = await consultar({ limit: 0 }).expect(200);
    expect(ids(respuesta)).toEqual([1, 3, 6, 2, 5]);
  });

  it.each([
    [[JEFE_R], '"unidad_ejecutora_id":6819', []],
    [[JEFE_R], '"unidad_ejecutora_id":"6818"', [1, 3, 6]],
    [[JEFE_R], '"id":"2,unidad_ejecutora_id:6819"', []],
    [[ABOGADO_R], '"usuario_id":50', []],
    [[ABOGADO_R], '"unidad_ejecutora_id":6819', [2, 5]],
    [[JEFE_R, ABOGADO_I], '"unidad_ejecutora_id":6819', [2, 5]],
    [['PROVEEDOR'], '"contratista.numero_documento":"555"', []],
    [['PROVEEDOR'], '"contratista.numero_documento":"123"', [3, 5]],
    [['PROVEEDOR'], '"id":"1,proveedor_numero_documento:555"', []],
  ])('%j con el filtro %s ve %j', async (roles, queryFilter, esperados) => {
    sesion(roles, '123');
    const respuesta = await consultar({ queryFilter }).expect(200);
    expect(ids(respuesta)).toEqual(esperados);
  });

  it('el proveedor ve los enviados a firma y los que rechazó; no los borradores ni los que rechazó otro', async () => {
    contratos = [...CONTRATOS, ...SIN_NUMERO];
    sesion(['PROVEEDOR'], '123');
    const respuesta = await consultar().expect(200);
    expect(ids(respuesta)).toEqual([8, 9, 3, 5]);
    expect(respuesta.body.Metadata.total).toBe(4);
  });

  it('el proveedor no puede pedir los que no se le han enviado a firma', async () => {
    contratos = [...CONTRATOS, ...SIN_NUMERO];
    for (const queryFilter of [
      '"id":"7"',
      '"id":"7,numero_contrato__isnull:true"',
      '"id":"11","numero_contrato__isnull":true',
    ]) {
      sesion(['PROVEEDOR'], '123');
      const respuesta = await consultar({ queryFilter }).expect(200);
      expect(ids(respuesta)).toEqual([]);
    }
  });

  it.each([ABOGADO_R, 'PROVEEDOR'])(
    '%s sin documento recibe 403 y no se consulta el CRUD',
    async (rol) => {
      sesion([rol]);
      await consultar().expect(403);
      expect(consultas).toBe(0);
    },
  );
});
