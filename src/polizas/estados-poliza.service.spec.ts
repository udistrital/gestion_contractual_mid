import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { environment } from 'src/environments/environment';
import { CrudPolizasEnMemoria } from '../../test/utils/crud-polizas-en-memoria';
import { AutorizacionUnidadService } from '../contrato-general/autorizacion-unidad.service';
import { AutenticacionMidService } from '../services/autenticacion-mid.service';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import { Wso2OauthService } from '../services/wso2-oauth.service';
import { EstadosPolizaService } from './estados-poliza.service';

// Ids ficticios: los estados de la póliza y el tipo del acta aún no existen en Parámetros.
const REGISTRADA = 90001;
const EN_REVISION_JEFE = 90002;
const DEVUELTA = 90003;
const TIPO_ACTA = 90010;
const ENV = {
  POLIZA_ESTADO_REGISTRADA_ID: String(REGISTRADA),
  POLIZA_ESTADO_EN_REVISION_JEFE_ID: String(EN_REVISION_JEFE),
  POLIZA_ESTADO_DEVUELTA_ID: String(DEVUELTA),
  POLIZA_TIPO_DOCUMENTO_ACTA_ID: String(TIPO_ACTA),
};

const RECTORIA = environment.UNIDADES_EJECUTORAS.RECTORIA;
const IDEXUD = environment.UNIDADES_EJECUTORAS.IDEXUD;
const MINUTA_APROBADA = environment.ESTADOS_INTERNOS.MINUTA_APROBADA;
const ABOGADO = 'ABOGADO_CONTRATACION_RECTOR';
const JEFE = 'JEFE_CONTRATACION_RECTOR';

// Token → roles que devuelve la autenticación simulada.
const ROLES_POR_TOKEN: Record<string, string[]> = {
  abogado: [ABOGADO],
  jefe: [JEFE],
  'abogado-idexud': ['ABOGADO_CONTRATACION_IDEXUD'],
  consulta: ['CONSULTA'],
};

const CONTRATO = 42;
const CONTRATO_IDEXUD = 43;
const CONTRATO_BORRADOR = 44;

const abogado = { usuario_id: 7, usuario_rol: ABOGADO };
const jefe = { usuario_id: 8, usuario_rol: JEFE };
const acta = (n: number) => ({
  documento_id: 170500 + n,
  documento_enlace: `enlace-${n}`,
});

describe('EstadosPolizaService (#447)', () => {
  let crud: CrudPolizasEnMemoria;
  let env: Record<string, string | undefined>;
  let service: EstadosPolizaService;

  beforeEach(() => {
    crud = new CrudPolizasEnMemoria()
      .conContrato(CONTRATO, RECTORIA, MINUTA_APROBADA)
      .conContrato(CONTRATO_IDEXUD, IDEXUD, MINUTA_APROBADA)
      .conContrato(
        CONTRATO_BORRADOR,
        RECTORIA,
        environment.ESTADOS_INTERNOS.BORRADOR,
      );
    env = { ...ENV };

    const responder = (metodo, endpoint, params?, body?) => {
      const { status, body: data } = crud.responder(
        metodo,
        endpoint,
        params,
        body,
      );
      if (status === 0)
        return { status: 502, data: null, error: 'sin respuesta' };
      return status >= 400
        ? { status, data, error: 'Error en el servicio externo' }
        : { status, data, error: null };
    };
    const crudService = {
      get: jest.fn(async (e, o) => responder('get', e, o?.params)),
      post: jest.fn(async (e, p) => responder('post', e, undefined, p)),
      put: jest.fn(async (e, p) => responder('put', e, undefined, p)),
      delete: jest.fn(async (e) => responder('delete', e)),
    } as unknown as GestionContractualCrudService;

    const wso2 = {
      obtenerUserInfo: jest.fn(async (authorization: string) => {
        const token = authorization.replace(/^Bearer /, '');
        return ROLES_POR_TOKEN[token]
          ? { status: 200, data: { email: token }, error: null }
          : { status: 401, data: {}, error: 'Error' };
      }),
    } as unknown as Wso2OauthService;
    const autenticacionMid = {
      obtenerRolesUsuario: jest.fn(async (email: string) => ({
        status: 200,
        data: { role: ROLES_POR_TOKEN[email] },
        error: null,
      })),
    } as unknown as AutenticacionMidService;
    const config = {
      get: (clave: string) => env[clave],
    } as unknown as ConfigService;

    service = new EstadosPolizaService(
      crudService,
      new AutorizacionUnidadService(wso2, autenticacionMid),
      config,
    );
  });

  async function rechazo(
    promesa: Promise<unknown>,
    status: number,
  ): Promise<any> {
    try {
      await promesa;
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(status);
      return (error as HttpException).getResponse();
    }
    throw new Error(`se esperaba ${status}`);
  }

  const crear = (body: any = {}, token = 'abogado') =>
    service.crearPoliza(
      {
        contrato_general_id: CONTRATO,
        numero_poliza: 'P-1',
        ...abogado,
        ...body,
      },
      token && `Bearer ${token}`,
    );
  const evento = (polizaId: number, cambio: any, token: string) =>
    service.registrarEvento(polizaId, cambio, `Bearer ${token}`);
  const enviar = (polizaId: number, n = 1, token = 'abogado') =>
    evento(
      polizaId,
      { evento: 'enviar-a-jefe', ...abogado, documento: acta(n) },
      token,
    );
  const devolver = (polizaId: number, token = 'jefe') =>
    evento(
      polizaId,
      { evento: 'devolver', ...jefe, motivo: 'Falta un amparo' },
      token,
    );
  const consultar = (polizaId: number, token = 'abogado') =>
    service.consultarEstados(polizaId, `Bearer ${token}`);
  const actasActivas = (polizaId: number) =>
    crud.documentos
      .filter((d) => d.entidad_id === polizaId && d.activo)
      .map((d) => d.documento_id);

  describe('recorrido registrar → enviar → devolver → reenviar', () => {
    it('registra cada estado con su actor y deja activa solo el acta más reciente', async () => {
      const creada = await crear();
      const id = creada.Data.id;
      expect(creada).toMatchObject({
        Status: 201,
        Data: {
          contrato_general_id: CONTRATO,
          estado: { codigo: 'REGISTRADA', usuario_id: 7 },
        },
      });
      expect((await consultar(id)).Data.acciones.map((a) => a.evento)).toEqual([
        'enviar-a-jefe',
      ]);

      const enviada = await enviar(id, 1);
      expect(enviada.Data).toMatchObject({
        estado: { codigo: 'EN_REVISION_JEFE', usuario_rol: ABOGADO },
        acta: {
          entidad_tipo: 'poliza',
          entidad_id: id,
          tipo_documento_id: TIPO_ACTA,
          usuario_id: 7,
          usuario_rol: ABOGADO,
        },
        actas_sin_desactivar: [],
      });
      expect(actasActivas(id)).toEqual([170501]);
      expect((await consultar(id)).Data.acciones).toEqual([]);
      expect((await consultar(id, 'jefe')).Data.acciones).toEqual([
        expect.objectContaining({
          evento: 'devolver',
          requiere_motivo: true,
          roles: [JEFE],
        }),
      ]);

      const devuelta = await devolver(id);
      expect(devuelta.Data.estado).toMatchObject({
        codigo: 'DEVUELTA',
        motivo: 'Falta un amparo',
        usuario_id: 8,
      });

      const reenviada = await enviar(id, 2);
      expect(reenviada.Data.actas_desactivadas).toHaveLength(1);
      expect(actasActivas(id)).toEqual([170502]);

      const { Data } = await consultar(id);
      expect(Data.estado.codigo).toBe('EN_REVISION_JEFE');
      expect(Data.historial.map((e) => e.codigo)).toEqual([
        'REGISTRADA',
        'EN_REVISION_JEFE',
        'DEVUELTA',
        'EN_REVISION_JEFE',
      ]);
    });
  });

  describe('POST /polizas', () => {
    it('guarda usuario_id y usuario_rol en la póliza y responde Data con el estado', async () => {
      const { Data } = await crear();
      expect(crud.polizas.get(Data.id)).toMatchObject({
        usuario_id: 7,
        usuario_rol: ABOGADO,
        activo: true,
      });
      expect(crud.escrituras()).toEqual([
        'POST polizas',
        'POST estados-poliza',
      ]);
    });

    it('401 sin token y no escribe', async () => {
      await rechazo(crear({}, ''), 401);
      expect(crud.escrituras()).toEqual([]);
    });

    it('401 con token inválido', async () => {
      await rechazo(crear({}, 'vencido'), 401);
    });

    it('403 si usuario_rol no es del usuario', async () => {
      await rechazo(crear({ usuario_rol: JEFE }), 403);
      expect(crud.escrituras()).toEqual([]);
    });

    it('403 si el rol no registra pólizas (jefe)', async () => {
      await rechazo(crear(jefe, 'jefe'), 403);
    });

    it('403 si la unidad del contrato no es la del abogado', async () => {
      await rechazo(
        crear({ usuario_rol: 'ABOGADO_CONTRATACION_IDEXUD' }, 'abogado-idexud'),
        403,
      );
    });

    it('422 si la unidad no tiene este flujo (IDEXUD)', async () => {
      const r = await rechazo(
        crear(
          {
            contrato_general_id: CONTRATO_IDEXUD,
            usuario_rol: 'ABOGADO_CONTRATACION_IDEXUD',
          },
          'abogado-idexud',
        ),
        422,
      );
      expect(r.Message).toContain('no tiene definido el flujo');
    });

    it('422 si el contrato no está en MINUTA_APROBADA (6817)', async () => {
      const r = await rechazo(
        crear({ contrato_general_id: CONTRATO_BORRADOR }),
        422,
      );
      expect(r.Message).toContain('MINUTA_APROBADA');
      expect(crud.escrituras()).toEqual([]);
    });

    it('422 si el contrato no tiene estados', async () => {
      crud.conContrato(45, RECTORIA, null);
      await rechazo(crear({ contrato_general_id: 45 }), 422);
    });

    it('404 si el contrato no existe', async () => {
      await rechazo(crear({ contrato_general_id: 999 }), 404);
    });

    it.each([
      [{ usuario_id: undefined }, 'usuario_id'],
      [{ usuario_id: 0 }, 'usuario_id'],
      [{ usuario_rol: '' }, 'usuario_rol'],
      [{ contrato_general_id: undefined }, 'contrato_general_id'],
    ])('400 con cuerpo inválido %j', async (cambio, campo) => {
      const r = await rechazo(crear(cambio), 400);
      expect(r.Message).toContain(campo);
    });

    it('500 con la variable que falta y sin escribir', async () => {
      env.POLIZA_ESTADO_REGISTRADA_ID = undefined;
      const r = await rechazo(crear(), 500);
      expect(r.Message).toContain('POLIZA_ESTADO_REGISTRADA_ID');
      expect(crud.llamadas).toEqual([]);
    });

    it('propaga el 400 del CRUD al crear la póliza', async () => {
      crud.fallar({ metodo: 'post', recurso: 'polizas', status: 400 });
      await rechazo(crear(), 400);
    });

    it('502 si el CRUD falla al crear la póliza', async () => {
      crud.fallar({ metodo: 'post', recurso: 'polizas', status: 500 });
      await rechazo(crear(), 502);
      expect(crud.estadosPoliza).toEqual([]);
    });

    it('502 si falla el estado: desactiva la póliza y no informa éxito', async () => {
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', status: 0 });
      const r = await rechazo(crear(), 502);
      const [poliza] = crud.polizas.values();
      expect(poliza.activo).toBe(false);
      expect(r.Data).toEqual({
        poliza_id: poliza.id,
        poliza_desactivada: true,
      });
      expect(crud.escrituras()).toEqual([
        'POST polizas',
        'POST estados-poliza',
        `DELETE polizas/${poliza.id}`,
      ]);
    });

    it('502 que avisa si tampoco pudo desactivar la póliza', async () => {
      crud
        .fallar({ metodo: 'post', recurso: 'estados-poliza' })
        .fallar({ metodo: 'delete', recurso: 'polizas' });
      const r = await rechazo(crear(), 502);
      expect(r.Data.poliza_desactivada).toBe(false);
      expect(r.Message).toContain('quedó activa sin estado');
    });

    it('502 si falla la consulta del estado del contrato', async () => {
      crud.fallar({ metodo: 'get', recurso: 'estados-contrato', status: 503 });
      await rechazo(crear(), 502);
    });
  });

  describe('POST /polizas/estados', () => {
    let id: number;
    beforeEach(async () => {
      id = (await crear()).Data.id;
      crud.llamadas.length = 0;
    });

    it('409 al repetir enviar-a-jefe', async () => {
      await enviar(id);
      const r = await rechazo(enviar(id, 2), 409);
      expect(r.Message).toContain('EN_REVISION_JEFE');
      expect(actasActivas(id)).toEqual([170501]);
    });

    it('409 al devolver una póliza que no está en revisión', async () => {
      await rechazo(devolver(id), 409);
    });

    it('409 al repetir devolver', async () => {
      await enviar(id);
      await devolver(id);
      await rechazo(devolver(id), 409);
    });

    it('403 si el abogado intenta devolver', async () => {
      await enviar(id);
      await rechazo(
        evento(id, { evento: 'devolver', ...abogado, motivo: 'x' }, 'abogado'),
        403,
      );
    });

    it('403 si el jefe intenta enviar', async () => {
      await rechazo(
        evento(
          id,
          { evento: 'enviar-a-jefe', ...jefe, documento: acta(1) },
          'jefe',
        ),
        403,
      );
    });

    it('403 si usuario_rol no está en el token', async () => {
      await rechazo(
        evento(
          id,
          { evento: 'enviar-a-jefe', ...abogado, documento: acta(1) },
          'jefe',
        ),
        403,
      );
    });

    it('403 si el usuario no tiene unidad autorizada', async () => {
      await rechazo(
        evento(
          id,
          {
            evento: 'enviar-a-jefe',
            usuario_id: 9,
            usuario_rol: 'CONSULTA',
            documento: acta(1),
          },
          'consulta',
        ),
        403,
      );
    });

    it('409 en una póliza anterior al flujo (sin estado)', async () => {
      crud.conPoliza(500, CONTRATO);
      await rechazo(enviar(500), 409);
    });

    it('422 en una póliza de IDEXUD', async () => {
      crud.conPoliza(501, CONTRATO_IDEXUD);
      await rechazo(
        evento(
          501,
          {
            evento: 'enviar-a-jefe',
            ...abogado,
            usuario_rol: 'ABOGADO_CONTRATACION_IDEXUD',
            documento: acta(1),
          },
          'abogado-idexud',
        ),
        422,
      );
    });

    it('404 si la póliza no existe o está inactiva', async () => {
      await rechazo(enviar(999), 404);
      crud.conPoliza(502, CONTRATO, { activo: false });
      await rechazo(enviar(502), 404);
    });

    it('500 si falta el tipo del acta, antes de escribir', async () => {
      env.POLIZA_TIPO_DOCUMENTO_ACTA_ID = undefined;
      const r = await rechazo(enviar(id), 500);
      expect(r.Message).toContain('POLIZA_TIPO_DOCUMENTO_ACTA_ID');
      expect(crud.escrituras()).toEqual([]);
    });

    it('devolver no necesita el tipo del acta', async () => {
      await enviar(id);
      env.POLIZA_TIPO_DOCUMENTO_ACTA_ID = undefined;
      await expect(devolver(id)).resolves.toMatchObject({ Status: 201 });
    });

    it('502 si falla registrar el acta: no cambia el estado', async () => {
      crud.fallar({ metodo: 'post', recurso: 'documentos-contratos' });
      await rechazo(enviar(id), 502);
      expect((await consultar(id)).Data.estado.codigo).toBe('REGISTRADA');
      expect(crud.escrituras()).toEqual(['POST documentos-contratos']);
    });

    it('502 si falla el estado: desactiva el acta nueva y conserva las anteriores', async () => {
      crud.conDocumento({
        entidad_tipo: 'poliza',
        entidad_id: id,
        tipo_documento_id: TIPO_ACTA,
        documento_id: 1,
      });
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', status: 0 });
      const r = await rechazo(enviar(id), 502);
      expect(r.Data.acta_desactivada).toBe(true);
      expect(actasActivas(id)).toEqual([1]);
      expect((await consultar(id)).Data.estado.codigo).toBe('REGISTRADA');
    });

    it('201 con actas_sin_desactivar si falla desactivar las anteriores', async () => {
      crud.conDocumento({
        entidad_tipo: 'poliza',
        entidad_id: id,
        tipo_documento_id: TIPO_ACTA,
        documento_id: 1,
      });
      crud.fallar({ metodo: 'delete', recurso: 'documentos-contratos' });
      const r = await enviar(id);
      expect(r.Data.actas_sin_desactivar).toHaveLength(1);
      expect(r.Data.estado.codigo).toBe('EN_REVISION_JEFE');
      expect(crud.escrituras()).toEqual([
        'POST documentos-contratos',
        'POST estados-poliza',
        expect.stringMatching(/^DELETE documentos-contratos\//),
      ]);
    });

    it('no desactiva documentos de otro tipo ni de otra póliza', async () => {
      crud
        .conDocumento({
          entidad_tipo: 'poliza',
          entidad_id: id,
          tipo_documento_id: 6805,
          documento_id: 2,
        })
        .conDocumento({
          entidad_tipo: 'poliza',
          entidad_id: id + 1,
          tipo_documento_id: TIPO_ACTA,
          documento_id: 3,
        });
      await enviar(id);
      expect(
        crud.documentos.filter((d) => d.activo).map((d) => d.documento_id),
      ).toEqual([2, 3, 170501]);
    });

    it('502 si falla el estado al devolver', async () => {
      await enviar(id);
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza' });
      await rechazo(devolver(id), 502);
      expect((await consultar(id)).Data.estado.codigo).toBe('EN_REVISION_JEFE');
    });

    it('502 si falla leer el historial', async () => {
      crud.fallar({ metodo: 'get', recurso: 'estados-poliza' });
      await rechazo(enviar(id), 502);
    });

    it('500 si el estado guardado no corresponde a los ids configurados', async () => {
      env.POLIZA_ESTADO_REGISTRADA_ID = '91111';
      await rechazo(enviar(id), 500);
    });
  });

  describe('PUT /polizas/{id}', () => {
    const actualizar = (polizaId: number, body: any = {}, token = 'abogado') =>
      service.actualizarPoliza(
        polizaId,
        { numero_poliza: 'P-2', usuario_rol: ABOGADO, ...body },
        `Bearer ${token}`,
      );

    it('edita en REGISTRADA y DEVUELTA, y responde 409 en EN_REVISION_JEFE', async () => {
      const id = (await crear()).Data.id;
      await expect(actualizar(id)).resolves.toMatchObject({
        Status: 200,
        Data: { numero_poliza: 'P-2' },
      });
      await enviar(id);
      const r = await rechazo(actualizar(id, { numero_poliza: 'P-3' }), 409);
      expect(r.Message).toContain('EN_REVISION_JEFE');
      expect(crud.polizas.get(id).numero_poliza).toBe('P-2');
      await devolver(id);
      await expect(
        actualizar(id, { numero_poliza: 'P-4' }),
      ).resolves.toMatchObject({ Status: 200 });
    });

    it('edita una póliza anterior al flujo (sin estado)', async () => {
      crud.conPoliza(600, CONTRATO);
      await expect(actualizar(600)).resolves.toMatchObject({ Status: 200 });
      expect(crud.polizas.get(600).contrato_general_id).toEqual({
        id: CONTRATO,
      });
    });

    it('401 sin token', async () => {
      crud.conPoliza(600, CONTRATO);
      await rechazo(
        service.actualizarPoliza(600, { usuario_rol: ABOGADO }, undefined),
        401,
      );
    });

    it('403 para el jefe y para otra unidad', async () => {
      crud.conPoliza(600, CONTRATO);
      await rechazo(actualizar(600, { usuario_rol: JEFE }, 'jefe'), 403);
      await rechazo(
        actualizar(
          600,
          { usuario_rol: 'ABOGADO_CONTRATACION_IDEXUD' },
          'abogado-idexud',
        ),
        403,
      );
    });

    it('400 sin usuario_rol o al cambiar el contrato', async () => {
      crud.conPoliza(600, CONTRATO);
      await rechazo(actualizar(600, { usuario_rol: undefined }), 400);
      await rechazo(actualizar(600, { contrato_general_id: 99 }), 400);
      await expect(
        actualizar(600, { contrato_general_id: CONTRATO }),
      ).resolves.toMatchObject({ Status: 200 });
    });

    it('404 si la póliza no existe', async () => {
      await rechazo(actualizar(999), 404);
    });

    it('502 si el CRUD falla al actualizar; propaga su 400', async () => {
      crud.conPoliza(600, CONTRATO);
      crud.fallar({ metodo: 'put', recurso: 'polizas', veces: 1 });
      await rechazo(actualizar(600), 502);
      crud.fallar({ metodo: 'put', recurso: 'polizas', status: 400, veces: 1 });
      await rechazo(actualizar(600), 400);
    });

    it('500 si faltan los ids de los estados', async () => {
      crud.conPoliza(600, CONTRATO);
      env.POLIZA_ESTADO_EN_REVISION_JEFE_ID = undefined;
      const r = await rechazo(actualizar(600), 500);
      expect(r.Message).toContain('POLIZA_ESTADO_EN_REVISION_JEFE_ID');
    });
  });

  describe('GET /polizas/estados', () => {
    it('póliza sin estados: 200 con estado null, historial vacío y sin acciones', async () => {
      crud.conPoliza(700, CONTRATO);
      const r = await consultar(700);
      expect(r).toMatchObject({
        Status: 200,
        Data: {
          poliza_id: 700,
          contrato_general_id: CONTRATO,
          unidad_ejecutora_id: RECTORIA,
          estado: null,
          historial: [],
          acciones: [],
        },
      });
    });

    it('un usuario sin unidad autorizada ve el estado sin acciones', async () => {
      crud.conPoliza(700, CONTRATO).conEstadoPoliza(700, REGISTRADA);
      const r = await consultar(700, 'consulta');
      expect(r.Data.estado.codigo).toBe('REGISTRADA');
      expect(r.Data.acciones).toEqual([]);
    });

    it('el abogado de IDEXUD no ve acciones sobre una póliza de Rectoría', async () => {
      crud.conPoliza(700, CONTRATO).conEstadoPoliza(700, REGISTRADA);
      expect((await consultar(700, 'abogado-idexud')).Data.acciones).toEqual(
        [],
      );
    });

    it('401 sin token; 404 si no existe; 500 sin configuración', async () => {
      crud.conPoliza(700, CONTRATO);
      await rechazo(service.consultarEstados(700, undefined), 401);
      await rechazo(consultar(999), 404);
      env.POLIZA_ESTADO_DEVUELTA_ID = undefined;
      await rechazo(consultar(700), 500);
    });
  });
});
