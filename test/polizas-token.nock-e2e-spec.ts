import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import nock from 'nock';
import request from 'supertest';
import { AppModule } from './../src/app.module';
import { environment } from './../src/environments/environment';
import {
  CrudPolizasEnMemoria,
  MetodoCrud,
} from './utils/crud-polizas-en-memoria';
import {
  ENTORNO_POLIZAS_PRUEBA,
  ESTADOS_POLIZA_PRUEBA as E,
  ROL_SUPERVISOR_PRUEBA,
} from './utils/entorno-polizas';

// #447 con #439: el flujo del acta de póliza reenvía al CRUD el token recibido (middleware
// global del AppModule) y un 401 del CRUD sale como 401, sin dejar la póliza o el acta a
// medias. CRUD en memoria detrás de nock; WSO2 y autenticacion_mid simulados. Tokens ficticios.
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
  AUTENTICACION_MID_SERVICE: 'http://authmid.test/v1',
  ...ENTORNO_POLIZAS_PRUEBA,
};

const RECTORIA = environment.UNIDADES_EJECUTORAS.RECTORIA;
const MINUTA_APROBADA = environment.ESTADOS_INTERNOS.MINUTA_APROBADA;
const ABOGADO = 'ABOGADO_CONTRATACION_RECTOR';
const JEFE = 'JEFE_CONTRATACION_RECTOR';

// El token es "Bearer ficticio-<usuario>"; WSO2 identifica al usuario por él.
const ROLES: Record<string, string[]> = {
  abogado: [ABOGADO],
  jefe: [JEFE],
  supervisor: [ROL_SUPERVISOR_PRUEBA],
};
const DOCUMENTOS: Record<string, string> = { supervisor: '1000000001' };
const token = (usuario: string) => `Bearer ficticio-${usuario}`;

const CONTRATO = 42;
const abogado = { usuario_id: 7, usuario_rol: ABOGADO };
const jefe = { usuario_id: 8, usuario_rol: JEFE };
const supervisor = { usuario_id: 9, usuario_rol: ROL_SUPERVISOR_PRUEBA };
const acta = (n: number) => ({
  documento_id: 170500 + n,
  documento_enlace: `enlace-${n}`,
});

const MENSAJE_401 =
  'La solicitud no está autorizada en gestion_contractual_crud';

describe('Póliza: reenvío del token y 401 del CRUD (#447 con #439, e2e con nock)', () => {
  let app: INestApplication;
  let crud: CrudPolizasEnMemoria;
  // Authorization con el que llegó al CRUD cada llamada.
  let recibidas: Array<{
    metodo: string;
    ruta: string;
    authorization?: string;
  }>;
  let logs: string[];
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

  afterAll(async () => {
    await app.close();
    nock.enableNetConnect();
    process.env = entornoPrevio;
  });

  beforeEach(() => {
    recibidas = [];
    logs = [];
    for (const nivel of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest
        .spyOn(Logger.prototype, nivel)
        .mockImplementation((...args: unknown[]) => {
          logs.push(
            args
              .map((a) => (typeof a === 'string' ? a : JSON.stringify(a)))
              .join(' '),
          );
        });
    }
    crud = new CrudPolizasEnMemoria()
      .conContrato(CONTRATO, RECTORIA, MINUTA_APROBADA)
      .conSupervisor(CONTRATO, 1000000001);

    (['get', 'post', 'put', 'delete'] as MetodoCrud[]).forEach((metodo) =>
      nock(CRUD)
        .persist()
        .intercept(/^\/v1\//, metodo.toUpperCase())
        .reply(function (uri, body) {
          const url = new URL(uri, CRUD);
          const ruta = url.pathname.replace(/^\/v1\//, '');
          recibidas.push({
            metodo,
            ruta,
            authorization: this.req.headers.authorization as string | undefined,
          });
          const cuerpo =
            typeof body === 'string' && body ? JSON.parse(body) : body;
          const { status, body: respuesta } = crud.responder(
            metodo,
            url.pathname,
            Object.fromEntries(url.searchParams.entries()),
            cuerpo,
          );
          return [status, respuesta];
        }),
    );
    nock('http://wso2.test')
      .persist()
      .get('/oauth2/userinfo')
      .reply(function () {
        const usuario = String(this.req.headers.authorization).replace(
          /^Bearer ficticio-/,
          '',
        );
        return ROLES[usuario] ? [200, { email: usuario }] : [401, {}];
      });
    nock('http://authmid.test')
      .persist()
      .post('/v1/token/userRol')
      .reply((_uri, body: any) => [
        200,
        { role: ROLES[body.user] ?? [], documento: DOCUMENTOS[body.user] },
      ]);
  });

  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
  });

  const servidor = () => app.getHttpServer();

  /** Ejecuta una petición al MID y devuelve la respuesta y las llamadas al CRUD que hizo. */
  async function llamar(peticion: request.Test) {
    const desde = recibidas.length;
    const respuesta = await peticion;
    return { respuesta, llamadas: recibidas.slice(desde) };
  }
  const crearPoliza = (usuario = 'abogado') =>
    request(servidor())
      .post('/polizas')
      .set('Authorization', token(usuario))
      .send({
        contrato_general_id: CONTRATO,
        numero_poliza: 'P-1',
        fecha_aprobacion: '2026-12-20',
        ...abogado,
      });
  const evento = (polizaId: number, cambio: any, usuario: string) =>
    request(servidor())
      .post('/polizas/estados')
      .query({ poliza_id: polizaId })
      .set('Authorization', token(usuario))
      .send(cambio);
  const registrarActa = (polizaId: number, n = 1) =>
    evento(
      polizaId,
      { evento: 'registrar-acta', ...abogado, documento: acta(n) },
      'abogado',
    );
  const consultar = (polizaId: number, usuario = 'abogado') =>
    request(servidor())
      .get('/polizas/estados')
      .query({ poliza_id: polizaId })
      .set('Authorization', token(usuario));
  const editar = (polizaId: number) =>
    request(servidor())
      .put(`/polizas/${polizaId}`)
      .set('Authorization', token('abogado'))
      .send({ numero_poliza: 'P-2', ...abogado });
  const estadosDe = (polizaId: number) =>
    crud.estadosPoliza
      .filter((e) => e.poliza_id?.id === polizaId && e.activo !== false)
      .map((e) => e.estado_parametro_id);
  const actasActivasDe = (polizaId: number) =>
    crud.documentos.filter(
      (d) =>
        d.entidad_id === polizaId &&
        d.entidad_tipo === 'poliza' &&
        d.activo !== false,
    );

  /** Todas las llamadas al CRUD llevan exactamente el token de la petición. */
  function esperarToken(llamadas: typeof recibidas, usuario: string) {
    expect(llamadas.length).toBeGreaterThan(0);
    expect(llamadas.filter((l) => l.authorization !== token(usuario))).toEqual(
      [],
    );
  }

  /** La respuesta y los logs no contienen ningún token. */
  function esperarSinToken(respuesta: request.Response) {
    expect(JSON.stringify(respuesta.body)).not.toContain('ficticio');
    expect(JSON.stringify(respuesta.headers)).not.toContain('ficticio');
    expect(logs.filter((l) => l.includes('ficticio'))).toEqual([]);
  }

  async function polizaEn(
    estado: 'POR_REGISTRAR_ACTA' | 'REGISTRADA' | 'EN_REVISION_SUPERVISOR',
  ) {
    const id = (await crearPoliza().expect(201)).body.Data.id as number;
    if (estado === 'POR_REGISTRAR_ACTA') return id;
    await registrarActa(id, 1).expect(201);
    if (estado === 'REGISTRADA') return id;
    await evento(id, { evento: 'enviar-a-jefe', ...abogado }, 'abogado').expect(
      201,
    );
    await evento(
      id,
      { evento: 'aprobar', ...jefe, documento: acta(2) },
      'jefe',
    ).expect(201);
    return id;
  }

  describe('reenvío del token', () => {
    it('cada paso del recorrido llega al CRUD con el token del usuario que lo pidió', async () => {
      const recursos = new Set<string>();
      const paso = async (
        peticion: request.Test,
        usuario: string,
        status: number,
      ) => {
        const { respuesta, llamadas } = await llamar(peticion);
        expect(respuesta.status).toBe(status);
        esperarToken(llamadas, usuario);
        esperarSinToken(respuesta);
        llamadas.forEach((l) => recursos.add(l.ruta.split('/')[0]));
        return respuesta;
      };

      const creada = await paso(crearPoliza(), 'abogado', 201);
      const id = creada.body.Data.id as number;
      await paso(registrarActa(id, 1), 'abogado', 201);
      // Edición en REGISTRADA: estado, PUT de la póliza y desactivación del acta.
      await paso(editar(id), 'abogado', 200);
      await paso(registrarActa(id, 2), 'abogado', 201);
      await paso(
        evento(id, { evento: 'enviar-a-jefe', ...abogado }, 'abogado'),
        'abogado',
        201,
      );
      await paso(consultar(id, 'jefe'), 'jefe', 200);
      await paso(
        evento(id, { evento: 'aprobar', ...jefe, documento: acta(3) }, 'jefe'),
        'jefe',
        201,
      );
      // El supervisor: lee los supervisores del contrato para saber si es el principal.
      await paso(consultar(id, 'supervisor'), 'supervisor', 200);
      await paso(
        evento(id, { evento: 'aprobar', ...supervisor }, 'supervisor'),
        'supervisor',
        201,
      );

      expect([...recursos].sort()).toEqual(
        expect.arrayContaining([
          'contratos-generales',
          'documentos-contratos',
          'estados-contrato',
          'estados-poliza',
          'polizas',
          'supervisores',
        ]),
      );
      expect(estadosDe(id).slice(-1)[0]).toBe(E.ACTA_APROBADA_SUPERVISOR);
    });

    it('amparos: la lectura del guard y la escritura llevan el token', async () => {
      const id = await polizaEn('POR_REGISTRAR_ACTA');
      crud.conAmparo(CONTRATO, id, { id: 501 });

      const creados = await llamar(
        request(servidor())
          .post('/amparos-polizas')
          .set('Authorization', token('abogado'))
          .send([
            { amparo_id: 6602, poliza_id: id, contrato_general_id: CONTRATO },
          ]),
      );
      expect(creados.respuesta.status).toBe(201);
      esperarToken(creados.llamadas, 'abogado');
      expect(
        creados.llamadas.map((l) => `${l.metodo} ${l.ruta.split('/')[0]}`),
      ).toEqual(
        expect.arrayContaining([
          'get polizas',
          'get estados-poliza',
          'post amparos-polizas',
        ]),
      );

      const editado = await llamar(
        request(servidor())
          .put('/amparos-polizas/501')
          .set('Authorization', token('abogado'))
          .send({ valor: 10 }),
      );
      expect(editado.respuesta.status).toBe(200);
      esperarToken(editado.llamadas, 'abogado');
      expect(editado.llamadas.map((l) => `${l.metodo} ${l.ruta}`)).toEqual(
        expect.arrayContaining([
          'get amparos-polizas/501',
          'put amparos-polizas/501',
        ]),
      );
      esperarSinToken(editado.respuesta);
    });

    it('las escrituras que deshacen una falla también llevan el token', async () => {
      const id = await polizaEn('POR_REGISTRAR_ACTA');
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', veces: 1 });

      const { respuesta, llamadas } = await llamar(registrarActa(id, 1));

      expect(respuesta.status).toBe(502);
      esperarToken(llamadas, 'abogado');
      // Se creó el acta, falló el estado y se desactivó el acta, con el mismo token.
      expect(
        llamadas.map((l) => l.metodo + ' ' + l.ruta.split('/')[0]),
      ).toEqual(
        expect.arrayContaining([
          'post documentos-contratos',
          'post estados-poliza',
          'delete documentos-contratos',
        ]),
      );
      expect(actasActivasDe(id)).toHaveLength(0);
    });

    it('sin token en la petición, el CRUD no recibe Authorization', async () => {
      const id = await polizaEn('POR_REGISTRAR_ACTA');
      const { llamadas } = await llamar(
        request(servidor()).get('/polizas/estados').query({ poliza_id: id }),
      );
      expect(llamadas.every((l) => l.authorization === undefined)).toBe(true);
    });
  });

  describe('un 401 del CRUD sale como 401 y no deja la póliza ni el acta a medias', () => {
    const MID_401 = {
      Success: false,
      Status: 401,
      Message: MENSAJE_401,
      Data: null,
    };

    it('consulta: 401 al leer la póliza', async () => {
      const id = await polizaEn('POR_REGISTRAR_ACTA');
      crud.fallar({ metodo: 'get', recurso: 'polizas', status: 401 });
      const { respuesta } = await llamar(consultar(id));
      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toEqual(MID_401);
      esperarSinToken(respuesta);
    });

    it('registrar la póliza: 401 al crearla, no queda nada', async () => {
      crud.fallar({ metodo: 'post', recurso: 'polizas', status: 401 });
      const { respuesta } = await llamar(crearPoliza());
      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toEqual(MID_401);
      expect(crud.polizas.size).toBe(0);
      expect(crud.estadosPoliza).toHaveLength(0);
      esperarSinToken(respuesta);
    });

    it('registrar la póliza: 401 en su estado, la póliza creada se desactiva', async () => {
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', status: 401 });
      const { respuesta } = await llamar(crearPoliza());
      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toMatchObject({
        Success: false,
        Status: 401,
        Message: `${MENSAJE_401}: la póliza se desactivó y no quedó registrada`,
        Data: { poliza_desactivada: true },
      });
      expect(
        [...crud.polizas.values()].filter((p) => p.activo !== false),
      ).toHaveLength(0);
      esperarSinToken(respuesta);
    });

    it('registrar el acta: 401 al guardarla, la póliza sigue igual', async () => {
      const id = await polizaEn('POR_REGISTRAR_ACTA');
      crud.fallar({
        metodo: 'post',
        recurso: 'documentos-contratos',
        status: 401,
      });
      const { respuesta } = await llamar(registrarActa(id, 1));
      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toEqual(MID_401);
      expect(actasActivasDe(id)).toHaveLength(0);
      expect(estadosDe(id)).toEqual([E.POR_REGISTRAR_ACTA]);
    });

    it('registrar el acta: 401 en el estado, el acta se desactiva y la póliza no cambia', async () => {
      const id = await polizaEn('POR_REGISTRAR_ACTA');
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', status: 401 });
      const { respuesta } = await llamar(registrarActa(id, 1));
      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toMatchObject({
        Status: 401,
        Message: `${MENSAJE_401}: la póliza no cambió de estado`,
        Data: { poliza_id: id, acta_desactivada: true },
      });
      expect(actasActivasDe(id)).toHaveLength(0);
      expect(estadosDe(id)).toEqual([E.POR_REGISTRAR_ACTA]);
      esperarSinToken(respuesta);
    });

    it('editar en REGISTRADA: 401 en el PUT, vuelve a REGISTRADA con su acta', async () => {
      const id = await polizaEn('REGISTRADA');
      crud.fallar({ metodo: 'put', recurso: 'polizas', status: 401 });
      const { respuesta } = await llamar(editar(id));
      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toEqual(MID_401);
      expect(estadosDe(id).slice(-1)[0]).toBe(E.REGISTRADA);
      expect(actasActivasDe(id)).toHaveLength(1);
      expect(crud.polizas.get(id).numero_poliza).toBe('P-1');
    });

    it('aprobación del supervisor: 401 al leer los supervisores', async () => {
      const id = await polizaEn('EN_REVISION_SUPERVISOR');
      crud.fallar({ metodo: 'get', recurso: 'supervisores', status: 401 });
      const { respuesta } = await llamar(
        evento(id, { evento: 'aprobar', ...supervisor }, 'supervisor'),
      );
      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toEqual(MID_401);
      expect(estadosDe(id).slice(-1)[0]).toBe(E.EN_REVISION_SUPERVISOR);
      esperarSinToken(respuesta);
    });

    it('guard de amparos: 401 en su lectura, no escribe', async () => {
      const id = await polizaEn('POR_REGISTRAR_ACTA');
      crud.conAmparo(CONTRATO, id, { id: 501 });
      crud.fallar({ metodo: 'get', recurso: 'amparos-polizas', status: 401 });
      const editado = await llamar(
        request(servidor())
          .put('/amparos-polizas/501')
          .set('Authorization', token('abogado'))
          .send({ valor: 10 }),
      );
      expect(editado.respuesta.status).toBe(401);
      expect(editado.respuesta.body).toEqual(MID_401);
      expect(editado.llamadas.some((l) => l.metodo === 'put')).toBe(false);

      crud.fallas = [];
      crud.fallar({ metodo: 'get', recurso: 'polizas', status: 401 });
      const creados = await llamar(
        request(servidor())
          .post('/amparos-polizas')
          .set('Authorization', token('abogado'))
          .send([
            { amparo_id: 6602, poliza_id: id, contrato_general_id: CONTRATO },
          ]),
      );
      expect(creados.respuesta.status).toBe(401);
      expect(creados.respuesta.body).toEqual(MID_401);
      expect(creados.llamadas.some((l) => l.metodo === 'post')).toBe(false);
      esperarSinToken(creados.respuesta);
    });

    it('amparos: 401 del CRUD en el PUT sale con el formato del MID', async () => {
      const id = await polizaEn('POR_REGISTRAR_ACTA');
      crud.conAmparo(CONTRATO, id, { id: 501 });
      crud.fallar({ metodo: 'put', recurso: 'amparos-polizas', status: 401 });
      const { respuesta } = await llamar(
        request(servidor())
          .put('/amparos-polizas/501')
          .set('Authorization', token('abogado'))
          .send({ valor: 10 }),
      );
      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toEqual(MID_401);
    });
  });
});
