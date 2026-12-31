import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import nock from 'nock';
import request from 'supertest';
import { AppModule } from './../src/app.module';

// El ordenador consulta los contratos de Rectoría enviados a firma y solo firma o
// rechaza los de su tercero. AppModule real y servicios externos simulados con nock; el CRUD simulado aplica el query.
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

// Terceros 99 (el usuario) y 50 (otro). Rectoría e IDEXUD. El 1 se rechazó después de
// enviarse a firma; el 6 es un borrador, aún sin número.
const CONTRATOS = [
  { id: 1, tercero: 99, estado: 6773, unidad: 6818, numero: '1' },
  { id: 2, tercero: 50, estado: 6774, unidad: 6818, numero: '2' },
  { id: 3, tercero: 99, estado: 6774, unidad: 6819, numero: '3' },
  { id: 4, tercero: 99, estado: 6774, unidad: 6818, numero: '4' },
  { id: 5, tercero: 50, estado: 6774, unidad: 6819, numero: '5' },
  { id: 6, tercero: 99, estado: 6773, unidad: 6818, numero: null },
];

describe('consulta de contratos del ordenador (e2e con nock)', () => {
  let app: INestApplication;
  let consultas: string[];
  let fallaConteo: boolean;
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
    consultas = [];
    fallaConteo = false;
    nock('http://parametros.test')
      .persist()
      .get(/.*/)
      .reply(200, {
        Success: true,
        Status: '200',
        Data: [6773, 6774, 6775].map((Id) => ({
          Id,
          Nombre: `Estado ${Id}`,
          Activo: true,
          TipoParametroId: { Id: 137 },
        })),
      });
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
        const params = new URL(uri, CRUD).searchParams;
        consultas.push(params.get('query'));
        if (fallaConteo && params.get('fields') === 'Id') return [400, {}];
        // Como GetFilters del CRUD: si un campo se repite, queda el último.
        const q = Object.fromEntries(
          params
            .get('query')
            .split(',')
            .map((c) => c.split(/:(.*)/s).slice(0, 2)),
        );
        const cumple = (campo: string, valor: unknown) =>
          q[campo] === undefined || q[campo] === String(valor);
        const lista = CONTRATOS.filter(
          (c) =>
            cumple('estados.estado_parametro_id', c.estado) &&
            cumple('unidad_ejecutora_id', c.unidad) &&
            cumple('numero_contrato__isnull', c.numero === null) &&
            cumple('id', c.id),
        );
        const limit = Number(params.get('limit'));
        const offset = Number(params.get('offset') ?? 0);
        return [
          200,
          {
            Success: true,
            Data: lista.slice(offset, offset + limit).map((c) => ({
              Id: c.id,
              UnidadEjecutoraId: c.unidad,
              estados: [{ estado_parametro_id: c.estado, actual: true }],
              ...(params.get('include')?.includes('ordenadores') && {
                ordenadores: [
                  { id: 1, tercero_id: 77, activo: false },
                  { id: 2, tercero_id: c.tercero, activo: true },
                ],
              }),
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

  it.each(['/contratos-generales', '/contratos-generales/ids/separados'])(
    '%s: los de Rectoría enviados a firma, con total y conteos del mismo conjunto',
    async (ruta) => {
      sesion(['ORDENADOR_DEL_GASTO'], '123');
      const respuesta = await consultar({}, ruta).expect(200);
      expect(ids(respuesta)).toEqual([1, 2, 4]);
      expect(respuesta.body.Metadata.total).toBe(3);
      expect(respuesta.body.Metadata.conteo_estados).toEqual({
        total: 3,
        estados: { 6773: 1, 6774: 2, 6775: 0 },
      });
    },
  );

  it('si fallan los conteos responde el listado sin ellos', async () => {
    sesion(['ORDENADOR_DEL_GASTO'], '123');
    fallaConteo = true;
    const respuesta = await consultar().expect(200);
    expect(ids(respuesta)).toEqual([1, 2, 4]);
    expect(respuesta.body.Metadata.conteo_estados).toBeUndefined();
  });

  it('filtro por estado y paginación: el total es el del filtro', async () => {
    sesion(['ORDENADOR_DEL_GASTO'], '123');
    const respuesta = await consultar({
      queryFilter: '"estados.estado_parametro_id":6774',
      limit: 1,
      offset: 1,
    }).expect(200);
    expect(ids(respuesta)).toEqual([4]);
    expect(respuesta.body.Metadata.total).toBe(2);
    expect(respuesta.body.Metadata.conteo_estados.total).toBe(3);
  });

  it.each([
    '"id":"3"',
    '"id":"6"',
    '"id":"6","numero_contrato__isnull":true',
    '"unidad_ejecutora_id":6819',
    '"unidad_ejecutora_id":"6819"',
  ])('no consulta contratos de IDEXUD ni sin enviar a firma (%s)', async (queryFilter) => {
    sesion(['ORDENADOR_DEL_GASTO'], '123');
    const respuesta = await consultar({ queryFilter }).expect(200);
    expect(ids(respuesta)).toEqual([]);
    expect(respuesta.body.Metadata.total).toBe(0);
  });

  it('filtrar por Rectoría devuelve los mismos contratos', async () => {
    sesion(['ORDENADOR_DEL_GASTO'], '123');
    const respuesta = await consultar({
      queryFilter: '"unidad_ejecutora_id":"6818"',
    }).expect(200);
    expect(ids(respuesta)).toEqual([1, 2, 4]);
  });

  it('el cliente no puede cambiar la unidad dentro de otro filtro', async () => {
    sesion(['ORDENADOR_DEL_GASTO'], '123');
    const respuesta = await consultar({
      queryFilter: '"id":"5,unidad_ejecutora_id:6819"',
    }).expect(200);
    expect(ids(respuesta)).toEqual([]);
  });

  it('marca como propios solo los contratos del ordenador', async () => {
    sesion(['ORDENADOR_DEL_GASTO'], '123');
    const respuesta = await consultar().expect(200);
    expect(respuesta.body.Data.map((c: any) => c.ordenador_propio)).toEqual([
      true,
      false,
      true,
    ]);
  });

  it.each([
    ['es de un ordenador anterior', [{ id: 2, tercero_id: 50, activo: true }]],
    ['no tiene tercero', [{ id: 2, tercero_id: null, activo: true }]],
    ['no tiene ordenador', []],
  ])('no firma ni rechaza si el contrato %s', async (_caso, Data) => {
    sesion(['ORDENADOR_DEL_GASTO'], '123');
    nock(CRUD)
      .get('/v1/ordenadores')
      .query({ query: 'contrato_general_id.id:2,activo:true', limit: 0 })
      .reply(200, { Data });
    const respuesta = await request(app.getHttpServer())
      .post('/contratos-generales/estados?contrato_id=2')
      .set('Authorization', 'Bearer ficticio')
      .send({
        usuario_id: 7,
        usuario_rol: 'ORDENADOR_DEL_GASTO',
        estado_parametro_id: 6774,
        estado_interno_parametro_id: 6800,
      })
      .expect(403);
    expect(respuesta.body.Message).toContain('ordenador del gasto asignado');
  });

  it('sin tercero identificado responde 403 y no consulta el CRUD', async () => {
    sesion(['ORDENADOR_DEL_GASTO']);
    await consultar().expect(403);
    expect(consultas).toEqual([]);
  });

  it('sin token responde 401 y no consulta el CRUD', async () => {
    await request(app.getHttpServer()).get('/contratos-generales').expect(401);
    expect(consultas).toEqual([]);
  });

  it.each([
    'JEFE_CONTRATACION_RECTOR',
    'ABOGADO_CONTRATACION_IDEXUD',
    'SUPERVISOR',
    'PROVEEDOR',
  ])('la consulta de %s no cambia', async (rol) => {
    sesion([rol], '123');
    const respuesta = await consultar().expect(200);
    expect(ids(respuesta)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(consultas).toEqual(['activo:true']);
    expect(respuesta.body.Metadata).not.toHaveProperty('conteo_estados');
    expect(respuesta.body.Data[0]).not.toHaveProperty('ordenador_propio');
  });
});
