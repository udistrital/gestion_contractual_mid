import { HttpStatus } from '@nestjs/common';
import { AlcanceOrdenadorService, esCambioDelCreador } from './alcance-ordenador.service';

describe('AlcanceOrdenadorService', () => {
  const TOKEN = 'Bearer ficticio';
  const obtenerIdentidadUsuario = jest.fn();
  const getTercero = jest.fn();
  const getCrud = jest.fn();
  let service: AlcanceOrdenadorService;

  const sesion = (roles: string[], extra = {}) =>
    obtenerIdentidadUsuario.mockResolvedValue({
      roles,
      documento: '123',
      rolesCompletos: true,
      ...extra,
    });
  const terceros = (data: any, status = 200, error: string | null = null) =>
    getTercero.mockResolvedValue({ status, data, error });
  beforeEach(() => {
    jest.resetAllMocks();
    service = new AlcanceOrdenadorService(
      { obtenerIdentidadUsuario } as any,
      { get: getTercero } as any,
      { get: getCrud } as any,
    );
    sesion(['ORDENADOR_DEL_GASTO']);
    terceros([
      { Tercero: { Id: 50 }, Identificacion: { Numero: '1234' } },
      { Tercero: { Id: 99 }, Identificacion: { Numero: '123' } },
    ]);
  });

  it('identifica al ordenador por el tercero de su documento', async () => {
    await expect(service.resolverAlcance(TOKEN)).resolves.toEqual({
      terceroOrdenadorId: 99,
      limites: [],
    });
  });

  const JEFE_R = 'JEFE_CONTRATACION_RECTOR';
  const JEFE_I = 'JEFE_CONTRATACION_IDEXUD';
  const ABOGADO_R = 'ABOGADO_CONTRATACION_RECTOR';
  const ABOGADO_I = 'ABOGADO_CONTRATACION_IDEXUD';
  const RECTORIA = { unidad_ejecutora_id: 6818 };
  const IDEXUD = { unidad_ejecutora_id: 6819 };
  const CREADOR = { usuario_id: 99 };
  const EN_IDEXUD = {
    proveedor_numero_documento: '123',
    ...IDEXUD,
    numero_contrato__isnull: true,
    'estados.actual': true,
    'estados.activo': true,
  };
  const DEL_PROVEEDOR = [
    { ...EN_IDEXUD, 'estados.estado_interno_parametro_id': 6802 },
    {
      ...EN_IDEXUD,
      'estados.estado_interno_parametro_id': 6803,
      'estados.usuario_rol': 'PROVEEDOR',
    },
    { proveedor_numero_documento: '123', numero_contrato__isnull: false },
  ];

  it.each([
    [[JEFE_R], [RECTORIA]],
    [[JEFE_I], [IDEXUD]],
    [[JEFE_R, JEFE_I], [RECTORIA, IDEXUD]],
    [[ABOGADO_R], [CREADOR]],
    [[ABOGADO_R, ABOGADO_I], [CREADOR]],
    [[JEFE_R, ABOGADO_R], [RECTORIA]],
    [[JEFE_R, ABOGADO_I], [RECTORIA, { ...IDEXUD, ...CREADOR }]],
    [[JEFE_I, ABOGADO_R], [IDEXUD, { ...RECTORIA, ...CREADOR }]],
    [['PROVEEDOR'], DEL_PROVEEDOR],
    [['CONTRATISTA'], DEL_PROVEEDOR],
    [['PROVEEDOR', ABOGADO_R], [CREADOR]],
    [['SUPERVISOR'], []],
    [['SUPERVISOR', 'PROVEEDOR'], []],
  ])('limita la consulta de %j', async (roles, limites) => {
    sesion(roles);
    await expect(service.resolverAlcance(TOKEN)).resolves.toEqual({
      terceroOrdenadorId: null,
      limites,
    });
  });

  it.each([ABOGADO_R, 'PROVEEDOR'])(
    '403 si %s no tiene documento',
    async (rol) => {
      sesion([rol], { documento: null });
      await expect(service.resolverAlcance(TOKEN)).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
      });
    },
  );

  it('sin todos los roles deja pasar al jefe o abogado y responde 502 a los demás', async () => {
    sesion(['JEFE_CONTRATACION_RECTOR'], { rolesCompletos: false });
    await expect(service.resolverAlcance(TOKEN)).resolves.toEqual({
      terceroOrdenadorId: null,
      limites: [RECTORIA],
    });
    sesion(['SUPERVISOR'], { rolesCompletos: false });
    await expect(service.resolverAlcance(TOKEN)).rejects.toMatchObject({
      status: HttpStatus.BAD_GATEWAY,
    });
  });

  it('403 si el usuario no tiene documento', async () => {
    sesion(['ORDENADOR_DEL_GASTO'], { documento: null });
    await expect(service.resolverAlcance(TOKEN)).rejects.toMatchObject({
      status: HttpStatus.FORBIDDEN,
    });
  });

  it.each([
    [[], 200, null, HttpStatus.FORBIDDEN],
    [[{ Tercero: { Id: 50 }, Identificacion: { Numero: '1234' } }], 200, null, HttpStatus.FORBIDDEN],
    [null, 404, 'no existe', HttpStatus.FORBIDDEN],
    [null, 500, 'falla', HttpStatus.BAD_GATEWAY],
  ])('sin tercero identificado (%j, %s) responde error', async (data, status, error, esperado) => {
    terceros(data, status, error);
    await expect(service.resolverAlcance(TOKEN)).rejects.toMatchObject({
      status: esperado,
    });
  });

  it.each([
    [{ proveedor_numero_documento: '123' }, '123', true],
    [{ proveedor_numero_documento: '1234' }, '123', false],
    [{ proveedor_numero_documento: null }, '123', false],
    [{ proveedor_numero_documento: null }, null, false],
  ])('proveedor: contrato %j con documento %s, permitido: %s', (contrato, documento, permitido) => {
    const validar = () => service.validarProveedorDelContrato(contrato, documento);
    if (permitido) expect(validar).not.toThrow();
    else expect(validar).toThrow(expect.objectContaining({ status: HttpStatus.FORBIDDEN }));
  });

  it.each([ABOGADO_R, 'ORDENADOR_DEL_GASTO'])(
    '502 si %s no tiene documento porque autenticacion_mid no respondió',
    async (rol) => {
      sesion([rol], { documento: null, rolesCompletos: false });
      await expect(service.resolverAlcance(TOKEN)).rejects.toMatchObject({
        status: HttpStatus.BAD_GATEWAY,
      });
    },
  );

  it('el abogado solo envía o declina los contratos que creó', async () => {
    await expect(
      service.validarCreadorDelContrato({ usuario_id: 99 }, '123'),
    ).resolves.toBeUndefined();
    for (const usuario_id of [50, null]) {
      await expect(
        service.validarCreadorDelContrato({ usuario_id }, '123'),
      ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    }
  });

  it.each([
    [ABOGADO_R, 6773, 6800, true],
    [ABOGADO_I, 6773, 6822, true],
    [ABOGADO_R, 6775, 6807, true],
    // Registrar, el paso al jefe tras las firmas (E15) y otros roles no se validan con el creador.
    [ABOGADO_R, 6773, 6799, false],
    [ABOGADO_I, 6774, 6800, false],
    [JEFE_R, 6773, 6800, false],
  ])('%s hacia %s/%s solo lo hace el creador: %s', (rol, general, interno, esperado) => {
    expect(
      esCambioDelCreador({
        usuario_rol: rol,
        estado_parametro_id: general,
        estado_interno_parametro_id: interno,
      }),
    ).toBe(esperado);
  });

  it('valida que el usuario sea el ordenador vigente del contrato', async () => {
    const ordenadores = (Data: any[]) =>
      getCrud.mockResolvedValue({ status: 200, data: { Data }, error: null });
    ordenadores([
      { id: 1, tercero_id: 50, activo: true },
      { id: 2, tercero_id: 99, activo: true },
    ]);
    await expect(
      service.validarOrdenadorDelContrato(42, '123'),
    ).resolves.toBeUndefined();
    ordenadores([{ id: 1, tercero_id: 50, activo: true }]);
    await expect(
      service.validarOrdenadorDelContrato(42, '123'),
    ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
  });
});
