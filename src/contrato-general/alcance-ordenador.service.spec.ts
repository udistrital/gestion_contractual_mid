import { HttpStatus } from '@nestjs/common';
import { AlcanceOrdenadorService } from './alcance-ordenador.service';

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
    await expect(service.resolverTercero(TOKEN)).resolves.toBe(99);
  });

  it.each(['ABOGADO_CONTRATACION_IDEXUD', 'SUPERVISOR', 'PROVEEDOR'])(
    'no cambia la consulta del rol %s',
    async (rol) => {
      sesion([rol]);
      await expect(service.resolverTercero(TOKEN)).resolves.toBeNull();
      expect(getTercero).not.toHaveBeenCalled();
    },
  );

  it('sin todos los roles deja pasar al jefe o abogado y responde 502 a los demás', async () => {
    sesion(['JEFE_CONTRATACION_RECTOR'], { rolesCompletos: false });
    await expect(service.resolverTercero(TOKEN)).resolves.toBeNull();
    sesion(['SUPERVISOR'], { rolesCompletos: false });
    await expect(service.resolverTercero(TOKEN)).rejects.toMatchObject({
      status: HttpStatus.BAD_GATEWAY,
    });
  });

  it('403 si el usuario no tiene documento', async () => {
    sesion(['ORDENADOR_DEL_GASTO'], { documento: null });
    await expect(service.resolverTercero(TOKEN)).rejects.toMatchObject({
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
    await expect(service.resolverTercero(TOKEN)).rejects.toMatchObject({
      status: esperado,
    });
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
