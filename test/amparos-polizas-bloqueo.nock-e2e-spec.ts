import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import request from 'supertest';
import nock from 'nock';
import { PolizasModule } from '../src/polizas/polizas.module';
import { GestionContractualCrudService } from '../src/services/gestion-contractual-crud.service';
import { environment } from '../src/environments/environment';
import {
  CrudPolizasEnMemoria,
  MetodoCrud,
} from './utils/crud-polizas-en-memoria';
import {
  ENTORNO_POLIZAS_PRUEBA,
  ESTADOS_POLIZA_PRUEBA as E,
} from './utils/entorno-polizas';

// #447: las rutas de amparos del MID responden 409 si el amparo es, o pasaría a ser, de
// una póliza de Rectoría que no está en POR_REGISTRAR_ACTA ni RECHAZADA. CRUD en memoria
// detrás de nock; controlador, guard y servicios reales.
const CRUD = 'http://crud.test/v1';

const RECTORIA = environment.UNIDADES_EJECUTORAS.RECTORIA;
const IDEXUD = environment.UNIDADES_EJECUTORAS.IDEXUD;
const MINUTA_APROBADA = environment.ESTADOS_INTERNOS.MINUTA_APROBADA;
const BORRADOR = environment.ESTADOS_INTERNOS.BORRADOR;

const CONTRATO = 42;
const CONTRATO_IDEXUD = 43;
const CONTRATO_BORRADOR = 44;

// Pólizas por estado.
const P_POR_REGISTRAR = 501;
const P_RECHAZADA = 502;
const P_REGISTRADA = 503;
const P_EN_REVISION_JEFE = 504;
const P_APROBADA = 505;
const P_IDEXUD = 506;
/** Rectoría, sin estados y con el contrato fuera de MINUTA_APROBADA: sin flujo. */
const P_SIN_ESTADO = 507;
/** Rectoría, sin estados y con el contrato en MINUTA_APROBADA: POR_REGISTRAR_ACTA inferido. */
const P_INFERIDA = 508;

// Amparos.
const A_LIBRE = 801; // de P_POR_REGISTRAR
const A_BLOQUEADO = 802; // de P_EN_REVISION_JEFE
const A_SIN_POLIZA = 803;
const A_IDEXUD = 804; // de P_IDEXUD
const A_REGISTRADA = 805; // de P_REGISTRADA
const A_APROBADA = 806; // de P_APROBADA
const A_RECHAZADA = 807; // de P_RECHAZADA
const A_SIN_ESTADO = 808; // de P_SIN_ESTADO
const A_INFERIDA = 809; // de P_INFERIDA

describe('Amparos de pólizas bloqueadas por el estado del acta (#447, e2e con nock)', () => {
  let app: INestApplication;
  let crud: CrudPolizasEnMemoria;

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect('127.0.0.1');
  });

  afterAll(() => {
    nock.enableNetConnect();
  });

  beforeEach(async () => {
    crud = new CrudPolizasEnMemoria()
      .conContrato(CONTRATO, RECTORIA, MINUTA_APROBADA)
      .conContrato(CONTRATO_IDEXUD, IDEXUD, BORRADOR)
      .conContrato(CONTRATO_BORRADOR, RECTORIA, BORRADOR)
      .conPoliza(P_POR_REGISTRAR, CONTRATO)
      .conEstadoPoliza(P_POR_REGISTRAR, E.POR_REGISTRAR_ACTA)
      .conPoliza(P_RECHAZADA, CONTRATO)
      .conEstadoPoliza(P_RECHAZADA, E.RECHAZADA)
      .conPoliza(P_REGISTRADA, CONTRATO)
      .conEstadoPoliza(P_REGISTRADA, E.REGISTRADA)
      .conPoliza(P_EN_REVISION_JEFE, CONTRATO)
      .conEstadoPoliza(P_EN_REVISION_JEFE, E.EN_REVISION_JEFE)
      .conPoliza(P_APROBADA, CONTRATO)
      .conEstadoPoliza(P_APROBADA, E.ACTA_APROBADA_SUPERVISOR)
      .conPoliza(P_IDEXUD, CONTRATO_IDEXUD)
      .conPoliza(P_SIN_ESTADO, CONTRATO_BORRADOR)
      .conPoliza(P_INFERIDA, CONTRATO)
      .conAmparo(CONTRATO, P_POR_REGISTRAR, { id: A_LIBRE })
      .conAmparo(CONTRATO, P_EN_REVISION_JEFE, { id: A_BLOQUEADO })
      .conAmparo(CONTRATO, null, { id: A_SIN_POLIZA })
      .conAmparo(CONTRATO_IDEXUD, P_IDEXUD, { id: A_IDEXUD })
      .conAmparo(CONTRATO, P_REGISTRADA, { id: A_REGISTRADA })
      .conAmparo(CONTRATO, P_APROBADA, { id: A_APROBADA })
      .conAmparo(CONTRATO, P_RECHAZADA, { id: A_RECHAZADA })
      .conAmparo(CONTRATO_BORRADOR, P_SIN_ESTADO, { id: A_SIN_ESTADO })
      .conAmparo(CONTRATO, P_INFERIDA, { id: A_INFERIDA });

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
              ...ENTORNO_POLIZAS_PRUEBA,
            }),
          ],
        }),
        PolizasModule,
      ],
    }).compile();
    // Las consultas del CRUD se reintentan ante un 5xx: sin espera en las pruebas.
    Object.assign(moduleFixture.get(GestionContractualCrudService), {
      esperaReintentoMs: 0,
    });
    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    nock.cleanAll();
    await app.close();
  });

  const servidor = () => app.getHttpServer();
  const editar = (id: number, cuerpo: any) =>
    request(servidor()).put(`/amparos-polizas/${id}`).send(cuerpo);
  const crear = (amparos: any[]) =>
    request(servidor()).post('/amparos-polizas').send(amparos);
  const eliminar = (id: number) =>
    request(servidor()).delete(`/amparos-polizas/${id}`);
  const amparo = (id: number) => crud.amparos.find((a) => a.id === id);
  const nuevo = (polizaId: number | null) => ({
    contrato_general_id: CONTRATO,
    poliza_id: polizaId,
    amparo_id: 2,
    valor: 500,
  });

  describe('PUT /amparos-polizas/:id', () => {
    it('409 al modificar un amparo de una póliza en revisión del jefe, sin escribir', async () => {
      const res = await editar(A_BLOQUEADO, {
        poliza_id: P_EN_REVISION_JEFE,
        valor: 2000,
      });

      expect(res.status).toBe(409);
      expect(res.body.Message).toContain(`póliza ${P_EN_REVISION_JEFE}`);
      expect(res.body.Message).toContain('EN_REVISION_JEFE');
      expect(res.body.Data.polizas_bloqueadas).toEqual([
        { poliza_id: P_EN_REVISION_JEFE, estado: 'EN_REVISION_JEFE' },
      ]);
      expect(crud.escrituras()).toEqual([]);
      expect(amparo(A_BLOQUEADO).valor).toBe(1000);
    });

    it('409 sin poliza_id en el cuerpo: se valida la póliza guardada del amparo', async () => {
      const res = await editar(A_BLOQUEADO, { valor: 2000 });

      expect(res.status).toBe(409);
      expect(crud.escrituras()).toEqual([]);
    });

    it('409 al mover un amparo hacia una póliza bloqueada', async () => {
      const res = await editar(A_LIBRE, { poliza_id: P_EN_REVISION_JEFE });

      expect(res.status).toBe(409);
      expect(crud.escrituras()).toEqual([]);
      expect(amparo(A_LIBRE).poliza_id).toEqual({ id: P_POR_REGISTRAR });
    });

    it('409 al vincular a una póliza bloqueada un amparo sin póliza', async () => {
      const res = await editar(A_SIN_POLIZA, { poliza_id: P_APROBADA });

      expect(res.status).toBe(409);
      expect(crud.escrituras()).toEqual([]);
    });

    it('409 al sacar un amparo de una póliza bloqueada (hacia otra libre o sin póliza)', async () => {
      const aOtra = await editar(A_BLOQUEADO, { poliza_id: P_POR_REGISTRAR });
      const desvincular = await editar(A_BLOQUEADO, { poliza_id: null });

      expect(aOtra.status).toBe(409);
      expect(desvincular.status).toBe(409);
      expect(crud.escrituras()).toEqual([]);
      expect(amparo(A_BLOQUEADO).poliza_id).toEqual({ id: P_EN_REVISION_JEFE });
    });

    it('409 en REGISTRADA y en ACTA_APROBADA_SUPERVISOR', async () => {
      const registrada = await editar(A_REGISTRADA, { valor: 1 });
      const aprobada = await editar(A_APROBADA, { valor: 1 });

      expect(registrada.status).toBe(409);
      expect(registrada.body.Message).toContain('REGISTRADA');
      expect(aprobada.status).toBe(409);
      expect(aprobada.body.Message).toContain('ACTA_APROBADA_SUPERVISOR');
      expect(crud.escrituras()).toEqual([]);
    });

    it('200 en POR_REGISTRAR_ACTA y en RECHAZADA', async () => {
      const porRegistrar = await editar(A_LIBRE, {
        poliza_id: P_POR_REGISTRAR,
        valor: 2000,
      });
      const rechazada = await editar(A_RECHAZADA, { valor: 3000 });

      expect(porRegistrar.status).toBe(200);
      expect(rechazada.status).toBe(200);
      expect(amparo(A_LIBRE).valor).toBe(2000);
      expect(amparo(A_RECHAZADA).valor).toBe(3000);
      // Editar los amparos no cambia el estado: la póliza sigue en RECHAZADA.
      expect(crud.escrituras()).toEqual([
        `PUT amparos-polizas/${A_LIBRE}`,
        `PUT amparos-polizas/${A_RECHAZADA}`,
      ]);
      expect(
        crud.estadosPoliza
          .filter((e) => (e.poliza_id?.id ?? e.poliza_id) === P_RECHAZADA)
          .filter((e) => e.activo)
          .map((e) => e.estado_parametro_id),
      ).toEqual([E.RECHAZADA]);
    });

    it('200 al mover un amparo entre pólizas editables y al desvincularlo de una editable', async () => {
      const mover = await editar(A_LIBRE, { poliza_id: P_RECHAZADA });
      const desvincular = await editar(A_RECHAZADA, { poliza_id: null });

      expect(mover.status).toBe(200);
      expect(desvincular.status).toBe(200);
      expect(amparo(A_LIBRE).poliza_id).toEqual({ id: P_RECHAZADA });
      expect(amparo(A_RECHAZADA).poliza_id).toBeNull();
    });

    it('amparo sin póliza: sigue como hoy, sin consultar estados', async () => {
      const res = await editar(A_SIN_POLIZA, { valor: 700 });

      expect(res.status).toBe(200);
      expect(amparo(A_SIN_POLIZA).valor).toBe(700);
      expect(
        crud.llamadas.filter((l) => l.ruta.startsWith('estados-poliza')),
      ).toEqual([]);
    });

    it('IDEXUD, póliza sin estado y póliza anterior al flujo: siguen como hoy', async () => {
      const idexud = await editar(A_IDEXUD, { valor: 1 });
      const sinEstado = await editar(A_SIN_ESTADO, { valor: 2 });
      const inferida = await editar(A_INFERIDA, { valor: 3 });

      expect([idexud.status, sinEstado.status, inferida.status]).toEqual([
        200, 200, 200,
      ]);
    });

    it('502 si no se puede consultar el amparo guardado, sin escribir', async () => {
      crud.fallar({ metodo: 'get', recurso: 'amparos-polizas' });

      const res = await editar(A_LIBRE, { valor: 1 });

      expect(res.status).toBe(502);
      expect(crud.escrituras()).toEqual([]);
    });

    it('502 si no se puede consultar el estado de la póliza, sin escribir', async () => {
      crud.fallar({ metodo: 'get', recurso: 'estados-poliza' });

      const res = await editar(A_LIBRE, { valor: 1 });

      expect(res.status).toBe(502);
      expect(crud.escrituras()).toEqual([]);
    });

    it('502 si no se puede consultar la póliza del cuerpo, sin escribir', async () => {
      crud.fallar({ metodo: 'get', recurso: 'polizas' });

      const res = await editar(A_SIN_POLIZA, { poliza_id: P_POR_REGISTRAR });

      expect(res.status).toBe(502);
      expect(crud.escrituras()).toEqual([]);
    });

    it('un amparo que no existe sigue respondiendo el 404 del CRUD', async () => {
      const res = await editar(99999, { valor: 1 });

      expect(res.status).toBe(404);
    });
  });

  describe('POST /amparos-polizas (lote)', () => {
    it('409 si una de las pólizas está bloqueada: valida todas antes y no crea ninguno', async () => {
      const res = await crear([
        nuevo(P_POR_REGISTRAR),
        nuevo(null),
        nuevo(P_EN_REVISION_JEFE),
        nuevo(P_APROBADA),
      ]);

      expect(res.status).toBe(409);
      expect(res.body.Data.polizas_bloqueadas).toEqual([
        { poliza_id: P_EN_REVISION_JEFE, estado: 'EN_REVISION_JEFE' },
        { poliza_id: P_APROBADA, estado: 'ACTA_APROBADA_SUPERVISOR' },
      ]);
      expect(crud.escrituras()).toEqual([]);
    });

    it('201 con pólizas editables, sin póliza, de IDEXUD y sin estado', async () => {
      const res = await crear([
        nuevo(P_POR_REGISTRAR),
        nuevo(P_RECHAZADA),
        nuevo(null),
        nuevo(P_IDEXUD),
        nuevo(P_SIN_ESTADO),
      ]);

      expect(res.status).toBe(201);
      expect(crud.escrituras()).toHaveLength(5);
    });

    it('502 si no se puede consultar una póliza del lote, y no crea ninguno', async () => {
      crud.fallar({ metodo: 'get', recurso: 'polizas', saltar: 1 });

      const res = await crear([nuevo(P_POR_REGISTRAR), nuevo(P_RECHAZADA)]);

      expect(res.status).toBe(502);
      expect(crud.escrituras()).toEqual([]);
    });

    it('un lote sin pólizas no consulta estados', async () => {
      const res = await crear([nuevo(null), nuevo(null)]);

      expect(res.status).toBe(201);
      expect(crud.llamadas.filter((l) => l.metodo === 'get')).toEqual([]);
    });
  });

  describe('DELETE /amparos-polizas/:id', () => {
    it('409 al desactivar un amparo de una póliza bloqueada (consulta el amparo guardado)', async () => {
      const res = await eliminar(A_BLOQUEADO);

      expect(res.status).toBe(409);
      expect(crud.escrituras()).toEqual([]);
      expect(amparo(A_BLOQUEADO).activo).toBe(true);
    });

    it('200 en póliza editable, sin póliza y de IDEXUD', async () => {
      const libre = await eliminar(A_LIBRE);
      const sinPoliza = await eliminar(A_SIN_POLIZA);
      const idexud = await eliminar(A_IDEXUD);

      expect([libre.status, sinPoliza.status, idexud.status]).toEqual([
        200, 200, 200,
      ]);
      expect(amparo(A_LIBRE).activo).toBe(false);
    });

    it('502 si no se puede consultar el amparo guardado, sin escribir', async () => {
      crud.fallar({ metodo: 'get', recurso: 'amparos-polizas' });

      const res = await eliminar(A_LIBRE);

      expect(res.status).toBe(502);
      expect(crud.escrituras()).toEqual([]);
      expect(amparo(A_LIBRE).activo).toBe(true);
    });
  });

  it('un id que no es entero y un cuerpo que no es arreglo siguen respondiendo 400, sin consultar', async () => {
    const idInvalido = await editar('abc' as unknown as number, { valor: 1 });
    const loteInvalido = await request(servidor())
      .post('/amparos-polizas')
      .send({ poliza_id: P_EN_REVISION_JEFE });

    expect(idInvalido.status).toBe(400);
    expect(loteInvalido.status).toBe(400);
    expect(crud.llamadas).toEqual([]);
  });

  it('GET /amparos-polizas no cambia', async () => {
    const res = await request(servidor())
      .get('/amparos-polizas')
      .query({ query: JSON.stringify({ poliza_id: P_EN_REVISION_JEFE }) });

    expect(res.status).toBe(200);
    expect(res.body.Data).toHaveLength(1);
  });
});
