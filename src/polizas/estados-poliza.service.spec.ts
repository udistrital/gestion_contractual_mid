import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { environment } from 'src/environments/environment';
import { CrudPolizasEnMemoria } from '../../test/utils/crud-polizas-en-memoria';
import {
  ENTORNO_POLIZAS_PRUEBA,
  ESTADOS_POLIZA_PRUEBA as E,
  ROL_SUPERVISOR_PRUEBA,
  TIPO_ACTA_PRUEBA,
} from '../../test/utils/entorno-polizas';
import { AutorizacionUnidadService } from '../contrato-general/autorizacion-unidad.service';
import { AutenticacionMidService } from '../services/autenticacion-mid.service';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import { Wso2OauthService } from '../services/wso2-oauth.service';
import { EstadosPolizaService } from './estados-poliza.service';
import { SupervisorPrincipalService } from './supervisor-principal.service';

const RECTORIA = environment.UNIDADES_EJECUTORAS.RECTORIA;
const IDEXUD = environment.UNIDADES_EJECUTORAS.IDEXUD;
const MINUTA_APROBADA = environment.ESTADOS_INTERNOS.MINUTA_APROBADA;
const BORRADOR = environment.ESTADOS_INTERNOS.BORRADOR;
const ABOGADO = 'ABOGADO_CONTRATACION_RECTOR';
const JEFE = 'JEFE_CONTRATACION_RECTOR';
const ABOGADO_IDEXUD = 'ABOGADO_CONTRATACION_IDEXUD';

// Token → roles que devuelve la autenticación simulada.
const ROLES_POR_TOKEN: Record<string, string[]> = {
  abogado: [ABOGADO],
  jefe: [JEFE],
  supervisor: [ROL_SUPERVISOR_PRUEBA],
  'supervisor-2': [ROL_SUPERVISOR_PRUEBA],
  'supervisor-sin-documento': [ROL_SUPERVISOR_PRUEBA],
  'abogado-idexud': [ABOGADO_IDEXUD],
  'jefe-idexud': ['JEFE_CONTRATACION_IDEXUD'],
  consulta: ['CONSULTA'],
};

// Documentos ficticios que autenticacion_mid devuelve por token (texto, como el servicio).
const DOCUMENTO_POR_TOKEN: Record<string, string> = {
  supervisor: ' 1000000001 ',
  'supervisor-2': '1000000002',
  jefe: '1000000003',
};
const DOC_PRINCIPAL = 1000000001;
const DOC_SEGUNDO = 1000000002;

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

describe('EstadosPolizaService (#447)', () => {
  let crud: CrudPolizasEnMemoria;
  let env: Record<string, string | undefined>;
  let service: EstadosPolizaService;
  let authMidFalla: boolean;

  beforeEach(() => {
    crud = new CrudPolizasEnMemoria()
      .conContrato(CONTRATO, RECTORIA, MINUTA_APROBADA)
      .conContrato(CONTRATO_IDEXUD, IDEXUD, BORRADOR)
      .conContrato(CONTRATO_BORRADOR, RECTORIA, BORRADOR)
      // Dos supervisores: el de menor id es el principal.
      .conSupervisor(CONTRATO, DOC_PRINCIPAL)
      .conSupervisor(CONTRATO, DOC_SEGUNDO);
    env = { ...ENTORNO_POLIZAS_PRUEBA };
    authMidFalla = false;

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
        // Con autenticacion_mid caído, WSO2 trae los roles (el documento solo lo da el MID).
        const data = authMidFalla
          ? { email: token, role: ROLES_POR_TOKEN[token] }
          : { email: token };
        return ROLES_POR_TOKEN[token]
          ? { status: 200, data, error: null }
          : { status: 401, data: {}, error: 'Error' };
      }),
    } as unknown as Wso2OauthService;
    const autenticacionMid = {
      obtenerRolesUsuario: jest.fn(async (email: string) =>
        authMidFalla && ROLES_POR_TOKEN[email]?.includes(ROL_SUPERVISOR_PRUEBA)
          ? { status: 500, data: null, error: 'falla simulada' }
          : {
              status: 200,
              data: {
                role: ROLES_POR_TOKEN[email],
                documento: DOCUMENTO_POR_TOKEN[email],
              },
              error: null,
            },
      ),
    } as unknown as AutenticacionMidService;
    const config = {
      get: (clave: string) => env[clave],
    } as unknown as ConfigService;

    service = new EstadosPolizaService(
      crudService,
      new AutorizacionUnidadService(wso2, autenticacionMid),
      config,
      new SupervisorPrincipalService(crudService, wso2, autenticacionMid),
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
        fecha_aprobacion: '2026-12-20',
        ...abogado,
        ...body,
      },
      token && `Bearer ${token}`,
    );
  const evento = (polizaId: number, cambio: any, token: string) =>
    service.registrarEvento(polizaId, cambio, `Bearer ${token}`);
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
  const rechazar = (polizaId: number, quien = jefe, token = 'jefe') =>
    evento(
      polizaId,
      { evento: 'rechazar', ...quien, motivo: 'Falta un amparo' },
      token,
    );
  const consultar = (polizaId: number, token = 'abogado') =>
    service.consultarEstados(polizaId, `Bearer ${token}`);
  const actualizar = (polizaId: number, body: any = {}, token = 'abogado') =>
    service.actualizarPoliza(
      polizaId,
      { numero_poliza: 'P-2', ...abogado, ...body },
      `Bearer ${token}`,
    );
  const actasActivas = (polizaId: number) =>
    crud.documentos
      .filter((d) => d.entidad_id === polizaId && d.activo)
      .map((d) => d.documento_id);
  const codigos = async (polizaId: number) =>
    (await consultar(polizaId)).Data.historial.map((e) => e.codigo);
  const acciones = async (polizaId: number, token: string) =>
    (await consultar(polizaId, token)).Data.acciones.map((a) => a.evento);

  /** Póliza en EN_REVISION_SUPERVISOR por el flujo completo hasta el jefe. */
  async function hastaSupervisor(): Promise<number> {
    const id = (await crear()).Data.id;
    await registrarActa(id, 1);
    await enviar(id);
    await aprobarJefe(id, 2);
    return id;
  }

  describe('recorrido completo', () => {
    it('registra cada estado con su actor, deja activa solo el acta vigente y ofrece las acciones de cada uno', async () => {
      const creada = await crear();
      const id = creada.Data.id;
      expect(creada).toMatchObject({
        Status: 201,
        Data: {
          contrato_general_id: CONTRATO,
          fecha_aprobacion: '2026-12-20',
          estado: { codigo: 'POR_REGISTRAR_ACTA', usuario_id: 7 },
        },
      });
      expect(await acciones(id, 'abogado')).toEqual(['registrar-acta']);

      const registrada = await registrarActa(id, 1);
      expect(registrada.Data).toMatchObject({
        estado: { codigo: 'REGISTRADA' },
        acta: {
          entidad_tipo: 'poliza',
          entidad_id: id,
          tipo_documento_id: TIPO_ACTA_PRUEBA,
          documento_id: 170501,
          usuario_id: 7,
          usuario_rol: ABOGADO,
        },
      });
      expect(await acciones(id, 'abogado')).toEqual(['enviar-a-jefe']);

      const enviada = await enviar(id);
      expect(enviada.Data.estado.codigo).toBe('EN_REVISION_JEFE');
      expect(enviada.Data.acta).toBeNull();
      expect(await acciones(id, 'abogado')).toEqual([]);
      expect(await acciones(id, 'jefe')).toEqual(['aprobar', 'rechazar']);

      const aprobada = await aprobarJefe(id, 2);
      expect(aprobada.Data.estados.map((e) => e.codigo)).toEqual([
        'ACTA_APROBADA_JEFE',
        'EN_REVISION_SUPERVISOR',
      ]);
      expect(aprobada.Data).toMatchObject({
        estado: { codigo: 'EN_REVISION_SUPERVISOR', usuario_rol: JEFE },
        acta: { documento_id: 170502, usuario_rol: JEFE },
        actas_sin_desactivar: [],
      });
      expect(aprobada.Data.actas_desactivadas).toHaveLength(1);
      expect(actasActivas(id)).toEqual([170502]);

      const { Data } = await consultar(id);
      expect(Data).toMatchObject({
        flujo: true,
        estado: { codigo: 'EN_REVISION_SUPERVISOR' },
        acta: { documento_id: 170502 },
      });
      expect(Data.historial.map((e) => [e.codigo, e.usuario_rol])).toEqual([
        ['POR_REGISTRAR_ACTA', ABOGADO],
        ['REGISTRADA', ABOGADO],
        ['EN_REVISION_JEFE', ABOGADO],
        ['ACTA_APROBADA_JEFE', JEFE],
        ['EN_REVISION_SUPERVISOR', JEFE],
      ]);
      expect(await acciones(id, 'supervisor')).toEqual(['aprobar', 'rechazar']);
      expect(await acciones(id, 'supervisor-2')).toEqual([]);
      expect(await acciones(id, 'jefe')).toEqual([]);

      const final = await evento(
        id,
        { evento: 'aprobar', ...supervisor },
        'supervisor',
      );
      expect(final.Data).toMatchObject({
        estado: {
          codigo: 'ACTA_APROBADA_SUPERVISOR',
          usuario_id: 9,
          usuario_rol: ROL_SUPERVISOR_PRUEBA,
        },
        acta: null,
      });
      expect(actasActivas(id)).toEqual([170502]);
      for (const token of ['abogado', 'jefe', 'supervisor']) {
        expect(await acciones(id, token)).toEqual([]);
      }
      await rechazo(actualizar(id), 409);
      expect(crud.polizas.get(id).fecha_aprobacion).toBe('2026-12-20');
    });
  });

  describe('rechazo y reenvío', () => {
    it('el jefe rechaza con motivo; el abogado carga el acta corregida y reenvía', async () => {
      const id = (await crear()).Data.id;
      await registrarActa(id, 1);
      await enviar(id);
      const rechazada = await rechazar(id);
      expect(rechazada.Data.estado).toMatchObject({
        codigo: 'RECHAZADA',
        motivo: 'Falta un amparo',
        usuario_id: 8,
      });
      // Se mantiene en RECHAZADA: la única acción es enviar al jefe con el acta corregida.
      const { Data } = await consultar(id);
      expect(Data.acciones).toEqual([
        expect.objectContaining({
          evento: 'enviar-a-jefe',
          actividad: 'Cargar acta corregida y enviar al jefe',
          destino: 'EN_REVISION_JEFE',
          requiere_documento: true,
          requiere_motivo: false,
        }),
      ]);
      expect(Data.acta.documento_id).toBe(170501);
      const sinActa = await rechazo(enviar(id), 400);
      expect(sinActa.Message).toContain('documento es obligatorio');
      await rechazo(registrarActa(id, 3), 409);
      expect(actasActivas(id)).toEqual([170501]);

      const reenviada = await reenviar(id, 3);
      expect(reenviada.Data).toMatchObject({
        estado: { codigo: 'EN_REVISION_JEFE', usuario_id: 7 },
        acta: { documento_id: 170503 },
        actas_desactivadas: [expect.any(Number)],
        actas_sin_desactivar: [],
      });
      expect(actasActivas(id)).toEqual([170503]);
      expect(await codigos(id)).toEqual([
        'POR_REGISTRAR_ACTA',
        'REGISTRADA',
        'EN_REVISION_JEFE',
        'RECHAZADA',
        'EN_REVISION_JEFE',
      ]);
    });

    it('desde REGISTRADA el envío sigue sin documento y GET no lo pide', async () => {
      const id = (await crear()).Data.id;
      await registrarActa(id, 1);
      const { Data } = await consultar(id);
      expect(Data.acciones).toEqual([
        expect.objectContaining({
          evento: 'enviar-a-jefe',
          requiere_documento: false,
        }),
      ]);
      const r = await rechazo(reenviar(id, 2), 400);
      expect(r.Message).toContain('documento no aplica');
      expect(actasActivas(id)).toEqual([170501]);
      await enviar(id);
      expect(actasActivas(id)).toEqual([170501]);
    });

    it('varios rechazos seguidos: cada reenvío deja activa solo el acta corregida', async () => {
      const id = (await crear()).Data.id;
      await registrarActa(id, 1);
      await enviar(id);
      for (const n of [2, 3, 4]) {
        await rechazar(id);
        await rechazo(rechazar(id), 409);
        await reenviar(id, n);
        expect(actasActivas(id)).toEqual([170500 + n]);
      }
      await aprobarJefe(id, 5);
      expect(actasActivas(id)).toEqual([170505]);
      expect(await codigos(id)).toEqual([
        'POR_REGISTRAR_ACTA',
        'REGISTRADA',
        'EN_REVISION_JEFE',
        'RECHAZADA',
        'EN_REVISION_JEFE',
        'RECHAZADA',
        'EN_REVISION_JEFE',
        'RECHAZADA',
        'EN_REVISION_JEFE',
        'ACTA_APROBADA_JEFE',
        'EN_REVISION_SUPERVISOR',
      ]);
    });

    it('solo el abogado reenvía: el jefe recibe 403', async () => {
      const id = (await crear()).Data.id;
      await registrarActa(id, 1);
      await enviar(id);
      await rechazar(id);
      await rechazo(
        evento(
          id,
          { evento: 'enviar-a-jefe', ...jefe, documento: acta(2) },
          'jefe',
        ),
        403,
      );
      expect(await acciones(id, 'jefe')).toEqual([]);
      expect((await consultar(id)).Data.estado.codigo).toBe('RECHAZADA');
    });

    describe('fallas al reenviar', () => {
      let id: number;
      beforeEach(async () => {
        id = (await crear()).Data.id;
        await registrarActa(id, 1);
        await enviar(id);
        await rechazar(id);
      });

      it('si falla registrar el acta corregida, nada cambia', async () => {
        crud.fallar({
          metodo: 'post',
          recurso: 'documentos-contratos',
          veces: 1,
        });
        await rechazo(reenviar(id, 2), 502);
        expect((await consultar(id)).Data.estado.codigo).toBe('RECHAZADA');
        expect(actasActivas(id)).toEqual([170501]);
      });

      it('si falla el cambio de estado, desactiva el acta nueva y sigue en RECHAZADA con la anterior', async () => {
        crud.fallar({ metodo: 'post', recurso: 'estados-poliza', veces: 1 });
        const r = await rechazo(reenviar(id, 2), 502);
        expect(r.Data).toMatchObject({ acta_desactivada: true });
        expect((await consultar(id)).Data.estado.codigo).toBe('RECHAZADA');
        expect(actasActivas(id)).toEqual([170501]);
        // El reintento registra otra vez el acta y completa el envío.
        await reenviar(id, 2);
        expect(actasActivas(id)).toEqual([170502]);
      });

      it('si tampoco se puede desactivar el acta nueva, lo informa', async () => {
        crud
          .fallar({ metodo: 'post', recurso: 'estados-poliza', veces: 1 })
          .fallar({
            metodo: 'delete',
            recurso: 'documentos-contratos',
            veces: 1,
          });
        const r = await rechazo(reenviar(id, 2), 502);
        expect(r.Message).toContain('quedó activa');
        expect(r.Data).toMatchObject({ acta_desactivada: false });
        expect((await consultar(id)).Data.estado.codigo).toBe('RECHAZADA');
      });

      it('si falla desactivar la anterior, queda en EN_REVISION_JEFE e informa', async () => {
        crud.fallar({
          metodo: 'delete',
          recurso: 'documentos-contratos',
          veces: 1,
        });
        const r = await reenviar(id, 2);
        expect(r.Data.estado.codigo).toBe('EN_REVISION_JEFE');
        expect(r.Data.actas_sin_desactivar).toHaveLength(1);
        // La próxima carga (aprobar del jefe) desactiva las dos anteriores.
        await aprobarJefe(id, 3);
        expect(actasActivas(id)).toEqual([170503]);
      });
    });

    it('tras un rechazo del supervisor (registrado aparte), el abogado también puede reenviar', async () => {
      crud
        .conPoliza(800, CONTRATO)
        .conEstadoPoliza(800, E.EN_REVISION_SUPERVISOR)
        .conEstadoPoliza(800, E.RECHAZADA);
      await reenviar(800, 4);
      expect((await consultar(800)).Data.estado.codigo).toBe(
        'EN_REVISION_JEFE',
      );
    });
  });

  describe('supervisor principal', () => {
    const aprobarSupervisor = (id: number, token = 'supervisor') =>
      evento(id, { evento: 'aprobar', ...supervisor }, token);

    it('el principal rechaza con motivo; el abogado corrige y la póliza vuelve a pasar por el jefe', async () => {
      const id = await hastaSupervisor();
      const rechazada = await rechazar(id, supervisor, 'supervisor');
      expect(rechazada.Data.estado).toMatchObject({
        codigo: 'RECHAZADA',
        motivo: 'Falta un amparo',
        usuario_rol: ROL_SUPERVISOR_PRUEBA,
      });
      await reenviar(id, 5);
      await aprobarJefe(id, 6);
      await aprobarSupervisor(id);
      expect(await codigos(id)).toEqual([
        'POR_REGISTRAR_ACTA',
        'REGISTRADA',
        'EN_REVISION_JEFE',
        'ACTA_APROBADA_JEFE',
        'EN_REVISION_SUPERVISOR',
        'RECHAZADA',
        'EN_REVISION_JEFE',
        'ACTA_APROBADA_JEFE',
        'EN_REVISION_SUPERVISOR',
        'ACTA_APROBADA_SUPERVISOR',
      ]);
      expect(actasActivas(id)).toEqual([170506]);
    });

    it('el segundo supervisor del contrato no es el principal: 403 y sin acciones', async () => {
      const id = await hastaSupervisor();
      const r = await rechazo(aprobarSupervisor(id, 'supervisor-2'), 403);
      expect(r.Message).toContain('supervisor principal');
      await rechazo(rechazar(id, supervisor, 'supervisor-2'), 403);
      expect(await acciones(id, 'supervisor-2')).toEqual([]);
      expect((await consultar(id)).Data.estado.codigo).toBe(
        'EN_REVISION_SUPERVISOR',
      );
    });

    it('se compara con el documento del token, no con el cuerpo', async () => {
      const id = await hastaSupervisor();
      // Mismo usuario_id del cuerpo que el principal, pero el token es de otro supervisor.
      await rechazo(
        evento(id, { evento: 'aprobar', ...supervisor }, 'supervisor-2'),
        403,
      );
      await rechazo(
        evento(
          id,
          {
            evento: 'aprobar',
            ...supervisor,
            documento_supervisor: DOC_PRINCIPAL,
          } as any,
          'supervisor-2',
        ),
        403,
      );
    });

    it('si el primero se desactivó, el principal es el siguiente activo de menor id', async () => {
      crud.supervisores[0].activo = false;
      const id = await hastaSupervisor();
      await rechazo(aprobarSupervisor(id, 'supervisor'), 403);
      await expect(
        aprobarSupervisor(id, 'supervisor-2'),
      ).resolves.toMatchObject({
        Status: 201,
      });
    });

    it('el menor id manda aunque el CRUD los devuelva en otro orden', async () => {
      crud.supervisores.reverse();
      const id = await hastaSupervisor();
      await rechazo(aprobarSupervisor(id, 'supervisor-2'), 403);
      await aprobarSupervisor(id, 'supervisor');
    });

    it('422 si el contrato no tiene supervisor activo o el principal no tiene documento', async () => {
      const id = await hastaSupervisor();
      crud.supervisores.forEach((s) => (s.activo = false));
      const r = await rechazo(aprobarSupervisor(id), 422);
      expect(r.Message).toContain('no tiene un supervisor activo');
      const { Data } = await consultar(id, 'supervisor');
      expect(Data.acciones).toEqual([]);
      expect(Data.aviso).toContain('no tiene un supervisor activo');

      crud.conSupervisor(CONTRATO, null);
      const sinDoc = await rechazo(aprobarSupervisor(id), 422);
      expect(sinDoc.Message).toContain('no tiene documento');
    });

    it('403 si autenticacion_mid no devuelve documento para el token', async () => {
      const id = await hastaSupervisor();
      await rechazo(aprobarSupervisor(id, 'supervisor-sin-documento'), 403);
    });

    it('502 si falla el CRUD de supervisores o autenticacion_mid; la consulta avisa sin fallar', async () => {
      const id = await hastaSupervisor();
      crud.fallar({ metodo: 'get', recurso: 'supervisores', veces: 1 });
      await rechazo(aprobarSupervisor(id), 502);
      crud.fallar({ metodo: 'get', recurso: 'supervisores', veces: 1 });
      const { Data } = await consultar(id, 'supervisor');
      expect(Data).toMatchObject({ acciones: [] });
      expect(Data.aviso).toContain('supervisores');

      authMidFalla = true;
      const r = await rechazo(aprobarSupervisor(id), 502);
      expect(r.Message).toContain('autenticacion_mid');
      expect((await consultar(id)).Data.estado.codigo).toBe(
        'EN_REVISION_SUPERVISOR',
      );
    });

    it('el rol del supervisor debe estar en el token', async () => {
      const id = await hastaSupervisor();
      await rechazo(
        evento(id, { evento: 'aprobar', ...supervisor }, 'jefe'),
        403,
      );
      await rechazo(
        evento(id, { evento: 'aprobar', ...abogado }, 'abogado'),
        403,
      );
    });

    it('sin POLIZA_ROL_SUPERVISOR su paso está deshabilitado: 403, sin acciones, y el resto llega a EN_REVISION_SUPERVISOR', async () => {
      env.POLIZA_ROL_SUPERVISOR = undefined;
      const id = await hastaSupervisor();
      expect((await consultar(id)).Data.estado.codigo).toBe(
        'EN_REVISION_SUPERVISOR',
      );
      const r = await rechazo(aprobarSupervisor(id), 403);
      expect(r).toEqual({
        Success: false,
        Status: 403,
        Message: 'La aprobación del supervisor aún no está habilitada',
        Data: null,
      });
      await rechazo(rechazar(id, supervisor, 'supervisor'), 403);
      // El jefe que repite aprobar no necesita esa variable: 409.
      await rechazo(aprobarJefe(id, 9), 409);
      for (const token of ['supervisor', 'abogado', 'jefe']) {
        const { Data } = await consultar(id, token);
        expect(Data.acciones).toEqual([]);
        expect(Data).not.toHaveProperty('aviso');
      }
      expect(await codigos(id)).toEqual([
        'POR_REGISTRAR_ACTA',
        'REGISTRADA',
        'EN_REVISION_JEFE',
        'ACTA_APROBADA_JEFE',
        'EN_REVISION_SUPERVISOR',
      ]);
    });

    it('400 si el supervisor envía documento; 409 si repite', async () => {
      const id = await hastaSupervisor();
      await rechazo(
        evento(
          id,
          { evento: 'aprobar', ...supervisor, documento: acta(5) },
          'supervisor',
        ),
        400,
      );
      await aprobarSupervisor(id);
      await rechazo(aprobarSupervisor(id), 409);
      await rechazo(rechazar(id, supervisor, 'supervisor'), 409);
    });

    it('502 si falla el estado del supervisor, sin cambiar la póliza', async () => {
      const id = await hastaSupervisor();
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', veces: 1 });
      await rechazo(aprobarSupervisor(id), 502);
      expect((await consultar(id)).Data.estado.codigo).toBe(
        'EN_REVISION_SUPERVISOR',
      );
    });
  });

  describe('aprobar del jefe en dos escrituras', () => {
    it('si falla EN_REVISION_SUPERVISOR no informa éxito, y repetir aprobar completa solo lo que falta', async () => {
      const id = (await crear()).Data.id;
      await registrarActa(id, 1);
      await enviar(id);
      // POST estados-poliza: el primero (ACTA_APROBADA_JEFE) pasa, el segundo falla.
      crud.fallar({
        metodo: 'post',
        recurso: 'estados-poliza',
        saltar: 1,
        veces: 1,
      });

      const r = await rechazo(aprobarJefe(id, 2), 502);
      expect(r.Data).toMatchObject({
        poliza_id: id,
        estado: 'ACTA_APROBADA_JEFE',
        pendiente: 'EN_REVISION_SUPERVISOR',
      });
      expect(r.Message).toContain('Repita aprobar');
      expect((await consultar(id)).Data.estado.codigo).toBe(
        'ACTA_APROBADA_JEFE',
      );
      expect(actasActivas(id)).toEqual([170502]);
      expect(await acciones(id, 'jefe')).toEqual(['aprobar']);
      expect(
        (await consultar(id, 'jefe')).Data.acciones[0].requiere_documento,
      ).toBe(false);

      crud.llamadas.length = 0;
      const completada = await aprobarJefe(id, 7, false);
      expect(completada.Data.estados.map((e) => e.codigo)).toEqual([
        'EN_REVISION_SUPERVISOR',
      ]);
      expect(completada.Data.acta).toBeNull();
      expect(crud.escrituras()).toEqual(['POST estados-poliza']);
      expect(await codigos(id)).toEqual([
        'POR_REGISTRAR_ACTA',
        'REGISTRADA',
        'EN_REVISION_JEFE',
        'ACTA_APROBADA_JEFE',
        'EN_REVISION_SUPERVISOR',
      ]);
      expect(actasActivas(id)).toEqual([170502]);
    });

    it('al completar ignora el documento y desactiva actas anteriores que quedaron activas', async () => {
      const id = (await crear()).Data.id;
      await registrarActa(id, 1);
      await enviar(id);
      crud
        .fallar({ metodo: 'delete', recurso: 'documentos-contratos', veces: 1 })
        .fallar({
          metodo: 'post',
          recurso: 'estados-poliza',
          saltar: 1,
          veces: 1,
        });
      await rechazo(aprobarJefe(id, 2), 502);
      expect(actasActivas(id)).toEqual([170501, 170502]);

      crud.llamadas.length = 0;
      const completada = await aprobarJefe(id, 8);
      expect(completada.Data.actas_desactivadas).toHaveLength(1);
      expect(actasActivas(id)).toEqual([170502]);
      expect(crud.escrituras()).toEqual([
        expect.stringMatching(/^DELETE documentos-contratos\//),
        'POST estados-poliza',
      ]);
    });

    it('si falla ACTA_APROBADA_JEFE desactiva el acta del jefe y sigue en revisión', async () => {
      const id = (await crear()).Data.id;
      await registrarActa(id, 1);
      await enviar(id);
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', veces: 1 });
      const r = await rechazo(aprobarJefe(id, 2), 502);
      expect(r.Data.acta_desactivada).toBe(true);
      expect(actasActivas(id)).toEqual([170501]);
      expect((await consultar(id)).Data.estado.codigo).toBe('EN_REVISION_JEFE');
    });

    it('si falla el acta del jefe no escribe estados', async () => {
      const id = (await crear()).Data.id;
      await registrarActa(id, 1);
      await enviar(id);
      crud.llamadas.length = 0;
      crud.fallar({
        metodo: 'post',
        recurso: 'documentos-contratos',
        veces: 1,
      });
      await rechazo(aprobarJefe(id, 2), 502);
      expect(crud.escrituras()).toEqual(['POST documentos-contratos']);
    });

    it('400 si el jefe aprueba sin documento desde EN_REVISION_JEFE', async () => {
      const id = (await crear()).Data.id;
      await registrarActa(id, 1);
      await enviar(id);
      const r = await rechazo(aprobarJefe(id, 2, false), 400);
      expect(r.Message).toContain('documento es obligatorio');
    });
  });

  describe('POST /polizas', () => {
    it('Rectoría: guarda usuario y fecha de aprobación digitada, y registra POR_REGISTRAR_ACTA', async () => {
      const { Data } = await crear();
      expect(crud.polizas.get(Data.id)).toMatchObject({
        usuario_id: 7,
        usuario_rol: ABOGADO,
        fecha_aprobacion: '2026-12-20',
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

    it('403 si usuario_rol no es del usuario, si el rol no registra o si la unidad es ajena', async () => {
      await rechazo(crear({ usuario_rol: JEFE }), 403);
      await rechazo(crear(jefe, 'jefe'), 403);
      await rechazo(
        crear({ usuario_rol: ABOGADO_IDEXUD }, 'abogado-idexud'),
        403,
      );
      expect(crud.escrituras()).toEqual([]);
    });

    it('422 si el contrato de Rectoría no está en MINUTA_APROBADA (6817)', async () => {
      const r = await rechazo(
        crear({ contrato_general_id: CONTRATO_BORRADOR }),
        422,
      );
      expect(r.Message).toContain('MINUTA_APROBADA');
      expect(crud.escrituras()).toEqual([]);
    });

    it('404 si el contrato no existe', async () => {
      await rechazo(crear({ contrato_general_id: 999 }), 404);
    });

    it.each([
      [{ usuario_id: undefined }, 'usuario_id'],
      [{ usuario_rol: '' }, 'usuario_rol'],
      [{ contrato_general_id: undefined }, 'contrato_general_id'],
    ])('400 con cuerpo inválido %j', async (cambio, campo) => {
      const r = await rechazo(crear(cambio), 400);
      expect(r.Message).toContain(campo);
    });

    it('500 en Rectoría con la variable que falta y sin escribir', async () => {
      env.POLIZA_ESTADO_POR_REGISTRAR_ACTA_ID = undefined;
      const r = await rechazo(crear(), 500);
      expect(r.Message).toContain('POLIZA_ESTADO_POR_REGISTRAR_ACTA_ID');
      expect(crud.escrituras()).toEqual([]);
    });

    it('propaga el 400 del CRUD; 502 ante otras fallas', async () => {
      crud.fallar({
        metodo: 'post',
        recurso: 'polizas',
        status: 400,
        veces: 1,
      });
      await rechazo(crear(), 400);
      crud.fallar({
        metodo: 'post',
        recurso: 'polizas',
        status: 500,
        veces: 1,
      });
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
    });

    it('502 que avisa si tampoco pudo desactivar la póliza', async () => {
      crud
        .fallar({ metodo: 'post', recurso: 'estados-poliza' })
        .fallar({ metodo: 'delete', recurso: 'polizas' });
      const r = await rechazo(crear(), 502);
      expect(r.Data.poliza_desactivada).toBe(false);
      expect(r.Message).toContain('quedó activa sin estado');
    });
  });

  describe('IDEXUD', () => {
    const crearIdexud = (body: any = {}, token = 'abogado-idexud') =>
      crear(
        {
          contrato_general_id: CONTRATO_IDEXUD,
          usuario_rol: ABOGADO_IDEXUD,
          ...body,
        },
        token,
      );

    it('registra y edita sus pólizas sin estados, sin 6817 y sin variables', async () => {
      env = {};
      const creada = await crearIdexud();
      expect(creada).toMatchObject({ Status: 201, Data: { estado: null } });
      expect(crud.escrituras()).toEqual(['POST polizas']);
      await expect(
        actualizar(
          creada.Data.id,
          { usuario_rol: ABOGADO_IDEXUD },
          'abogado-idexud',
        ),
      ).resolves.toMatchObject({ Status: 200 });
      expect(crud.estadosPoliza).toEqual([]);
    });

    it('mantiene token, rol y unidad', async () => {
      await rechazo(crearIdexud({}, ''), 401);
      await rechazo(
        crearIdexud({ usuario_rol: 'JEFE_CONTRATACION_IDEXUD' }, 'jefe-idexud'),
        403,
      );
      await rechazo(crearIdexud({ usuario_rol: ABOGADO }, 'abogado'), 403);
      crud.conPoliza(900, CONTRATO_IDEXUD);
      await rechazo(actualizar(900, { usuario_rol: ABOGADO }, 'abogado'), 403);
    });

    it('los eventos responden 422 y la consulta indica que no hay flujo', async () => {
      crud.conPoliza(900, CONTRATO_IDEXUD);
      await rechazo(
        evento(
          900,
          {
            evento: 'registrar-acta',
            ...abogado,
            usuario_rol: ABOGADO_IDEXUD,
            documento: acta(1),
          },
          'abogado-idexud',
        ),
        422,
      );
      env = {};
      const { Data } = await consultar(900, 'abogado-idexud');
      expect(Data).toMatchObject({
        flujo: false,
        estado: null,
        historial: [],
        acciones: [],
      });
    });
  });

  describe('pólizas anteriores sin estado', () => {
    it('de Rectoría con el contrato en 6817: se toman como POR_REGISTRAR_ACTA', async () => {
      crud.conPoliza(600, CONTRATO);
      const { Data } = await consultar(600);
      expect(Data).toMatchObject({
        estado: { codigo: 'POR_REGISTRAR_ACTA', inferido: true, id: null },
        historial: [],
      });
      expect(Data.acciones.map((a) => a.evento)).toEqual(['registrar-acta']);
      await expect(actualizar(600)).resolves.toMatchObject({ Status: 200 });

      await registrarActa(600, 1);
      expect(await codigos(600)).toEqual(['REGISTRADA']);
    });

    it('de Rectoría con el contrato fuera de 6817: sin estado, sin acciones y sin edición', async () => {
      crud.conPoliza(601, CONTRATO_BORRADOR);
      const { Data } = await consultar(601);
      expect(Data).toMatchObject({ estado: null, historial: [], acciones: [] });
      await rechazo(registrarActa(601, 1), 409);
      const r = await rechazo(actualizar(601), 409);
      expect(r.Message).toContain('MINUTA_APROBADA');
    });
  });

  describe('POST /polizas/estados: permisos y repeticiones', () => {
    let id: number;
    beforeEach(async () => {
      id = (await crear()).Data.id;
    });

    it('409 al repetir o adelantar acciones', async () => {
      await rechazo(enviar(id), 409); // sin acta
      await registrarActa(id, 1);
      await rechazo(registrarActa(id, 2), 409); // ya tiene acta
      await enviar(id);
      await rechazo(enviar(id), 409); // repetido
      await rechazo(registrarActa(id, 2), 409); // en revisión
      await rechazar(id);
      await rechazo(rechazar(id), 409); // repetido
    });

    it('409 si al enviar no hay un acta activa', async () => {
      await registrarActa(id, 1);
      crud.documentos.forEach((d) => (d.activo = false));
      const r = await rechazo(enviar(id), 409);
      expect(r.Message).toContain('acta activa');
    });

    it('403 por rol o unidad', async () => {
      await registrarActa(id, 1);
      await rechazo(
        evento(id, { evento: 'enviar-a-jefe', ...jefe }, 'jefe'),
        403,
      );
      await rechazo(
        evento(id, { evento: 'enviar-a-jefe', ...abogado }, 'jefe'),
        403,
      );
      await rechazo(
        evento(
          id,
          { evento: 'enviar-a-jefe', ...abogado, usuario_rol: ABOGADO_IDEXUD },
          'abogado-idexud',
        ),
        403,
      );
      await enviar(id);
      await rechazo(
        evento(
          id,
          { evento: 'aprobar', ...abogado, documento: acta(2) },
          'abogado',
        ),
        403,
      );
      await rechazo(
        evento(
          id,
          {
            evento: 'rechazar',
            usuario_id: 1,
            usuario_rol: 'CONSULTA',
            motivo: 'x',
          },
          'consulta',
        ),
        403,
      );
    });

    it('404 si la póliza no existe o está inactiva', async () => {
      await rechazo(registrarActa(999, 1), 404);
      crud.conPoliza(502, CONTRATO, { activo: false });
      await rechazo(registrarActa(502, 1), 404);
    });

    it('500 si falta el tipo del acta, antes de escribir', async () => {
      env.POLIZA_TIPO_DOCUMENTO_ACTA_ID = undefined;
      crud.llamadas.length = 0;
      const r = await rechazo(registrarActa(id, 1), 500);
      expect(r.Message).toContain('POLIZA_TIPO_DOCUMENTO_ACTA_ID');
      expect(crud.escrituras()).toEqual([]);
    });

    it('rechazar no necesita el tipo del acta', async () => {
      await registrarActa(id, 1);
      await enviar(id);
      env.POLIZA_TIPO_DOCUMENTO_ACTA_ID = undefined;
      await expect(rechazar(id)).resolves.toMatchObject({ Status: 201 });
    });

    it('registrar-acta y reenvío: si falla el estado desactiva el acta nueva; si falla desactivar la anterior, informa', async () => {
      crud.fallar({
        metodo: 'post',
        recurso: 'estados-poliza',
        status: 0,
        veces: 1,
      });
      const r = await rechazo(registrarActa(id, 1), 502);
      expect(r.Data.acta_desactivada).toBe(true);
      expect(actasActivas(id)).toEqual([]);

      await registrarActa(id, 1);
      await enviar(id);
      await rechazar(id);
      crud.fallar({
        metodo: 'delete',
        recurso: 'documentos-contratos',
        veces: 1,
      });
      const corregida = await reenviar(id, 2);
      expect(corregida.Data.actas_sin_desactivar).toHaveLength(1);
      expect(corregida.Data.estado.codigo).toBe('EN_REVISION_JEFE');
    });

    it('enviar y rechazar: 502 sin cambiar de estado si falla el CRUD', async () => {
      await registrarActa(id, 1);
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', veces: 1 });
      await rechazo(enviar(id), 502);
      expect((await consultar(id)).Data.estado.codigo).toBe('REGISTRADA');
      await enviar(id);
      crud.fallar({ metodo: 'post', recurso: 'estados-poliza', veces: 1 });
      await rechazo(rechazar(id), 502);
      expect((await consultar(id)).Data.estado.codigo).toBe('EN_REVISION_JEFE');
    });

    it('502 si falla leer el historial; 500 si el estado guardado no es de la configuración', async () => {
      crud.fallar({ metodo: 'get', recurso: 'estados-poliza', veces: 1 });
      await rechazo(registrarActa(id, 1), 502);
      env.POLIZA_ESTADO_POR_REGISTRAR_ACTA_ID = '91111';
      await rechazo(registrarActa(id, 1), 500);
    });
  });

  describe('PUT /polizas/{id}', () => {
    it('solo en POR_REGISTRAR_ACTA, REGISTRADA y RECHAZADA', async () => {
      const id = (await crear()).Data.id;
      await expect(actualizar(id)).resolves.toMatchObject({
        Status: 200,
        Data: { acta_desactualizada: false },
      });
      await registrarActa(id, 1);
      await enviar(id);
      await rechazo(actualizar(id, { numero_poliza: 'P-3' }), 409);
      await rechazar(id);
      await expect(
        actualizar(id, { numero_poliza: 'P-4' }),
      ).resolves.toMatchObject({ Data: { acta_desactualizada: false } });
      // Editar en RECHAZADA no cambia el estado ni desactiva el acta.
      expect((await consultar(id)).Data.estado.codigo).toBe('RECHAZADA');
      expect(actasActivas(id)).toEqual([170501]);
      await reenviar(id, 2);
      await aprobarJefe(id, 3);
      const r = await rechazo(actualizar(id), 409);
      expect(r.Message).toContain('EN_REVISION_SUPERVISOR');
      expect(crud.polizas.get(id).numero_poliza).toBe('P-4');
    });

    describe('en REGISTRADA', () => {
      let id: number;
      beforeEach(async () => {
        id = (await crear()).Data.id;
        await registrarActa(id, 1);
        crud.llamadas.length = 0;
      });

      it('vuelve a POR_REGISTRAR_ACTA, desactiva el acta y avisa', async () => {
        const r = await actualizar(id, { numero_poliza: 'P-9' });
        expect(r).toMatchObject({
          Status: 200,
          Data: {
            numero_poliza: 'P-9',
            acta_desactualizada: true,
            estado: { codigo: 'POR_REGISTRAR_ACTA', usuario_id: 7 },
            actas_sin_desactivar: [],
          },
        });
        expect(r.Message).toContain('cargar el acta');
        expect(r.Data.actas_desactivadas).toHaveLength(1);
        expect(crud.escrituras()).toEqual([
          'POST estados-poliza',
          `PUT polizas/${id}`,
          expect.stringMatching(/^DELETE documentos-contratos\//),
        ]);
        expect(actasActivas(id)).toEqual([]);
        const { Data } = await consultar(id);
        expect(Data).toMatchObject({
          estado: { codigo: 'POR_REGISTRAR_ACTA' },
          acta: null,
        });
        expect(Data.acciones.map((a) => a.evento)).toEqual(['registrar-acta']);
        await rechazo(enviar(id), 409);
        await registrarActa(id, 2);
        await enviar(id);
      });

      it('400 sin usuario_id, antes de escribir', async () => {
        await rechazo(actualizar(id, { usuario_id: undefined }), 400);
        expect(crud.escrituras()).toEqual([]);
      });

      it('si falla el estado: 502 y nada cambia', async () => {
        crud.fallar({ metodo: 'post', recurso: 'estados-poliza', veces: 1 });
        await rechazo(actualizar(id, { numero_poliza: 'P-9' }), 502);
        expect(crud.polizas.get(id).numero_poliza).toBe('P-1');
        expect((await consultar(id)).Data.estado.codigo).toBe('REGISTRADA');
        expect(actasActivas(id)).toEqual([170501]);
      });

      it.each([
        [500, 502],
        [400, 400],
      ])(
        'si el PUT falla (%i): desactiva el estado nuevo y la póliza sigue en REGISTRADA sin la edición (%i)',
        async (statusCrud, statusMid) => {
          crud.fallar({
            metodo: 'put',
            recurso: 'polizas',
            status: statusCrud,
            veces: 1,
          });
          await rechazo(actualizar(id, { numero_poliza: 'P-9' }), statusMid);
          expect(crud.polizas.get(id).numero_poliza).toBe('P-1');
          expect((await consultar(id)).Data.estado.codigo).toBe('REGISTRADA');
          expect(actasActivas(id)).toEqual([170501]);
          await enviar(id);
        },
      );

      it('si el PUT falla y no se puede revertir: queda en POR_REGISTRAR_ACTA sin la edición, y lo informa', async () => {
        crud
          .fallar({ metodo: 'put', recurso: 'polizas', veces: 1 })
          .fallar({ metodo: 'delete', recurso: 'estados-poliza', veces: 1 });
        const r = await rechazo(actualizar(id, { numero_poliza: 'P-9' }), 502);
        expect(r.Data).toEqual({
          poliza_id: id,
          estado: 'POR_REGISTRAR_ACTA',
          poliza_actualizada: false,
        });
        expect(crud.polizas.get(id).numero_poliza).toBe('P-1');
        expect((await consultar(id)).Data.estado.codigo).toBe(
          'POR_REGISTRAR_ACTA',
        );
        await rechazo(enviar(id), 409);
      });

      it('si falla desactivar el acta: 200 con actas_sin_desactivar, y no se puede enviar', async () => {
        crud.fallar({
          metodo: 'delete',
          recurso: 'documentos-contratos',
          veces: 1,
        });
        const r = await actualizar(id, { numero_poliza: 'P-9' });
        expect(r.Data).toMatchObject({
          acta_desactualizada: true,
          actas_desactivadas: [],
        });
        expect(r.Data.actas_sin_desactivar).toHaveLength(1);
        expect(crud.polizas.get(id).numero_poliza).toBe('P-9');
        await rechazo(enviar(id), 409);
        await registrarActa(id, 2);
        expect(actasActivas(id)).toEqual([170502]);
      });

      it('500 sin el tipo del acta, antes de escribir', async () => {
        env.POLIZA_TIPO_DOCUMENTO_ACTA_ID = undefined;
        await rechazo(actualizar(id), 500);
        expect(crud.escrituras()).toEqual([]);
      });
    });

    it('no cambia la fecha de aprobación si no se envía', async () => {
      const id = (await crear()).Data.id;
      await actualizar(id, { numero_poliza: 'P-9' });
      expect(crud.polizas.get(id).fecha_aprobacion).toBe('2026-12-20');
    });

    it('400 sin usuario_rol o al cambiar el contrato; 401; 403 para el jefe; 404', async () => {
      const id = (await crear()).Data.id;
      await rechazo(actualizar(id, { usuario_rol: undefined }), 400);
      await rechazo(actualizar(id, { contrato_general_id: 99 }), 400);
      await rechazo(
        service.actualizarPoliza(id, { usuario_rol: ABOGADO }, undefined),
        401,
      );
      await rechazo(actualizar(id, jefe, 'jefe'), 403);
      await rechazo(actualizar(999), 404);
    });

    it('502 si el CRUD falla; propaga su 400', async () => {
      const id = (await crear()).Data.id;
      crud.fallar({ metodo: 'put', recurso: 'polizas', veces: 1 });
      await rechazo(actualizar(id), 502);
      crud.fallar({ metodo: 'put', recurso: 'polizas', status: 400, veces: 1 });
      await rechazo(actualizar(id), 400);
    });
  });

  describe('GET /polizas/estados', () => {
    it('acta vigente y sin acciones para un usuario sin unidad autorizada', async () => {
      const id = (await crear()).Data.id;
      await registrarActa(id, 1);
      const { Data } = await consultar(id, 'consulta');
      expect(Data).toMatchObject({
        estado: { codigo: 'REGISTRADA' },
        acta: { documento_id: 170501 },
      });
      expect(Data.acciones).toEqual([]);
    });

    it('sin el tipo del acta configurado, muestra el estado sin acta', async () => {
      const id = (await crear()).Data.id;
      env.POLIZA_TIPO_DOCUMENTO_ACTA_ID = undefined;
      const { Data } = await consultar(id);
      expect(Data.acta).toBeNull();
    });

    it('401 sin token; 404 si no existe; 500 sin los ids', async () => {
      crud.conPoliza(700, CONTRATO);
      await rechazo(service.consultarEstados(700, undefined), 401);
      await rechazo(consultar(999), 404);
      env.POLIZA_ESTADO_RECHAZADA_ID = undefined;
      await rechazo(consultar(700), 500);
    });
  });
});
