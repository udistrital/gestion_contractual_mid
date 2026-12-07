import { HttpException, HttpStatus } from '@nestjs/common';
import { environment } from 'src/environments/environment';
import { AutenticacionMidService } from '../services/autenticacion-mid.service';
import { Wso2OauthService } from '../services/wso2-oauth.service';
import { AutorizacionUnidadService } from './autorizacion-unidad.service';

const RECTORIA = environment.UNIDADES_EJECUTORAS.RECTORIA;
const IDEXUD = environment.UNIDADES_EJECUTORAS.IDEXUD;

describe('AutorizacionUnidadService (#430)', () => {
  let wso2Oauth: jest.Mocked<Pick<Wso2OauthService, 'obtenerUserInfo'>>;
  let autenticacionMid: jest.Mocked<
    Pick<AutenticacionMidService, 'obtenerRolesUsuario'>
  >;
  let service: AutorizacionUnidadService;

  beforeEach(() => {
    wso2Oauth = {
      obtenerUserInfo: jest.fn(),
    };
    autenticacionMid = {
      obtenerRolesUsuario: jest.fn(),
    };
    service = new AutorizacionUnidadService(
      wso2Oauth as unknown as Wso2OauthService,
      autenticacionMid as unknown as AutenticacionMidService,
    );
  });

  function simularSesion(rolesMid: string[], rolesWso2?: string | string[]) {
    wso2Oauth.obtenerUserInfo.mockResolvedValue({
      status: 200,
      data: { email: 'abogado@udistrital.edu.co', role: rolesWso2 },
      error: null,
    });
    autenticacionMid.obtenerRolesUsuario.mockResolvedValue({
      status: 200,
      data: { role: [...rolesMid, 'Internal/everyone'] },
      error: null,
    });
  }

  it.each(['', undefined, 'Basic abc', 'Bearer   '])(
    'rechaza con 401 si el encabezado Authorization es inválido (%s)',
    async (header) => {
      await expect(
        service.validarUnidadAutorizada(header, RECTORIA),
      ).rejects.toMatchObject({ status: HttpStatus.UNAUTHORIZED });
      expect(wso2Oauth.obtenerUserInfo).not.toHaveBeenCalled();
    },
  );

  it('rechaza con 401 si WSO2 userinfo responde 401', async () => {
    wso2Oauth.obtenerUserInfo.mockResolvedValue({
      status: 401,
      data: null,
      error: 'No autorizado',
    });

    await expect(
      service.validarUnidadAutorizada('Bearer token-expirado', RECTORIA),
    ).rejects.toMatchObject({ status: HttpStatus.UNAUTHORIZED });
  });

  it.each([
    ['ABOGADO_CONTRATACION_RECTOR', RECTORIA, IDEXUD],
    ['ABOGADO_UND_01', RECTORIA, IDEXUD],
    ['ABOGADO_CONTRATACION_IDEXUD', IDEXUD, RECTORIA],
    ['ABOGADO_UND_02', IDEXUD, RECTORIA],
  ])(
    'abogado de una unidad (%s) autoriza %i y rechaza %i con 403',
    async (rol, permitida, prohibida) => {
      simularSesion([rol]);

      const permisos = await service.validarUnidadAutorizada(
        'Bearer token-valido',
        permitida,
      );
      expect(permisos.esJefe).toBe(false);
      expect(permisos.unidadesPermitidas).toEqual([permitida]);

      await expect(
        service.validarUnidadAutorizada('Bearer token-valido', prohibida),
      ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    },
  );

  it('no duplica la unidad cuando coexisten ambos esquemas de rol para la misma unidad', async () => {
    simularSesion(['ABOGADO_CONTRATACION_RECTOR', 'ABOGADO_UND_01']);

    const permisos = await service.obtenerPermisosUnidad('Bearer tok');
    expect(permisos.unidadesPermitidas).toEqual([RECTORIA]);
  });

  it('abogado de ambas unidades autoriza Rectoría e IDEXUD y rechaza otra unidad', async () => {
    simularSesion(['ABOGADO_UND_01', 'ABOGADO_UND_02']);

    await expect(
      service.validarUnidadAutorizada('Bearer tok', RECTORIA),
    ).resolves.toBeDefined();
    await expect(
      service.validarUnidadAutorizada('Bearer tok', IDEXUD),
    ).resolves.toBeDefined();
    await expect(
      service.validarUnidadAutorizada('Bearer tok', 9999),
    ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
  });

  it.each(['JEFE_CONTRATACION_RECTOR', 'JEFE_CONTRATACION_IDEXUD'])(
    'jefe (%s) puede operar en cualquier unidad ejecutora',
    async (rolJefe) => {
      simularSesion([rolJefe]);

      const permisos = await service.validarUnidadAutorizada('Bearer tok', 7777);
      expect(permisos.esJefe).toBe(true);
      expect(permisos.autoriza(RECTORIA)).toBe(true);
      expect(permisos.autoriza(IDEXUD)).toBe(true);
    },
  );

  it.each<[string[]]>([
    [['ORDENADOR_DEL_GASTO']],
    [['PROVEEDOR']],
    [['ADMIN_ARGO']],
    [['ABOGADO']],
    [[]],
  ])('usuario sin unidad autorizada (%p) recibe 403 Forbidden', async (roles) => {
    simularSesion(roles);

    try {
      await service.validarUnidadAutorizada('Bearer tok', RECTORIA);
      fail('Debió rechazar con 403');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(HttpStatus.FORBIDDEN);
    }
  });
});
