import { Test, TestingModule } from '@nestjs/testing';
import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { PolizasService } from './polizas.service';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import { SERVICIOS_EXTERNOS } from '../services/servicios.module';

jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;

function crearErrorAxios(status?: number, data?: any) {
  return Object.assign(new Error('error axios'), {
    isAxiosError: true,
    response: status ? { status, data } : undefined,
  });
}

describe('PolizasService', () => {
  let service: PolizasService;
  let requestMock: jest.Mock;

  beforeEach(async () => {
    requestMock = jest.fn();
    // La capa de servicios hace cada petición con axios.request y la URL
    // completa (host + v1 + ruta). Se deja en la forma
    // { method, url, params, data } que verifican las pruebas.
    const CRUD = 'http://crud.test/v1/';
    mockedAxios.request = jest.fn((config: any) =>
      requestMock({
        method: config.method.toUpperCase(),
        url: config.url.substring(CRUD.length),
        ...(config.params && { params: config.params }),
        ...(config.data !== undefined && { data: config.data }),
      }),
    ) as any;
    mockedAxios.isAxiosError.mockImplementation(
      <T = any, D = any, P = any>(
        error: any,
      ): error is axios.AxiosError<T, D, P> => !!error?.isAxiosError,
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PolizasService,
        ...SERVICIOS_EXTERNOS,
        {
          provide: ConfigService,
          useValue: { get: () => 'http://crud.test/' },
        },
      ],
    }).compile();

    service = module.get<PolizasService>(PolizasService);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('consulta GESTION_CONTRACTUAL_CRUD_SERVICE con /v1 y timeout de 5000 ms', async () => {
    requestMock.mockResolvedValue({ status: 200, data: { Data: [] } });

    await service.consultar('polizas', {});

    // El host configurado no trae la versión: la agrega la capa de servicios.
    expect(mockedAxios.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'get',
        url: 'http://crud.test/v1/polizas',
        timeout: 5000,
      }),
    );
  });

  it('lanza error si falta GESTION_CONTRACTUAL_CRUD_SERVICE', () => {
    expect(
      () => new GestionContractualCrudService({ get: () => undefined } as any),
    ).toThrow('Configuración faltante para GESTION_CONTRACTUAL_CRUD_SERVICE');
  });

  it('consultar: traduce filtro y orden, y devuelve la forma de los consumidores', async () => {
    requestMock.mockResolvedValue({
      status: 200,
      data: {
        Success: true,
        Status: '200',
        Data: [
          {
            id: 1,
            contrato_general_id: { id: 1, numero_contrato: null },
            fecha_inicio: '2026-01-01T00:00:00Z',
          },
        ],
        Metadata: { total: 1 },
      },
    });

    const resultado = await service.consultar('polizas', {
      query: '{"contrato_general_id":1,"activo":true}',
      limit: '1',
      sortBy: 'id',
      orderBy: 'ASC',
      include: 'estados',
    });

    expect(requestMock).toHaveBeenCalledWith({
      method: 'GET',
      url: 'polizas',
      params: {
        query: 'contrato_general_id.id:1,activo:true',
        sortby: 'id',
        order: 'asc',
        include: 'estados',
        limit: '1',
        offset: undefined,
      },
    });
    expect(resultado).toEqual({
      status: 200,
      body: {
        Success: true,
        Status: 200,
        Data: [{ id: 1, contrato_general_id: 1, fecha_inicio: '2026-01-01' }],
        Metadata: { total: 1 },
      },
    });
  });

  it('consultar: sin include no envía el parámetro al CRUD', async () => {
    requestMock.mockResolvedValue({ status: 200, data: { Data: [] } });

    await service.consultar('polizas', {});

    expect(requestMock.mock.calls[0][0].params).not.toHaveProperty('include');
  });

  it('consultar: responde 400 si el filtro no es JSON', async () => {
    const error = await Promise.resolve()
      .then(() => service.consultar('polizas', { query: 'activo:true' }))
      .catch((e) => e);

    expect(error.getStatus()).toBe(400);
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('crear: envía la llave foránea como { id }', async () => {
    requestMock.mockResolvedValue({
      status: 201,
      data: {
        Success: true,
        Status: '201',
        Data: { id: 3, contrato_general_id: { id: 1 } },
      },
    });

    const resultado = await service.crear('polizas', {
      contrato_general_id: 1,
    });

    expect(requestMock).toHaveBeenCalledWith({
      method: 'POST',
      url: 'polizas',
      data: { contrato_general_id: { id: 1 } },
    });
    expect(resultado.body).toEqual({
      Success: true,
      Status: 201,
      Data: { id: 3, contrato_general_id: 1 },
    });
  });

  describe('crearAmparos', () => {
    const amparos = [
      { contrato_general_id: 10, amparo_id: 6602 },
      { contrato_general_id: 10, amparo_id: 6605 },
    ];

    it('registra uno por uno y responde 201 con los creados', async () => {
      requestMock
        .mockResolvedValueOnce({
          status: 201,
          data: { Status: '201', Data: { id: 1 } },
        })
        .mockResolvedValueOnce({
          status: 201,
          data: { Status: '201', Data: { id: 2 } },
        });

      const resultado = await service.crearAmparos('amparos-polizas', amparos);

      expect(requestMock).toHaveBeenCalledTimes(2);
      expect(requestMock.mock.calls[0][0]).toEqual({
        method: 'POST',
        url: 'amparos-polizas',
        data: { contrato_general_id: { id: 10 }, amparo_id: 6602 },
      });
      expect(resultado).toEqual({
        status: 201,
        body: {
          Success: true,
          Status: 201,
          Message: 'Amparos creados',
          Data: [{ id: 1 }, { id: 2 }],
          Metadata: { total: 2 },
        },
      });
    });

    it('si falla una parte sigue con los demás y responde 206', async () => {
      const error = Object.assign(new Error('400'), {
        isAxiosError: true,
        response: {
          status: 400,
          data: { Message: 'amparo_id es obligatorio' },
        },
      });
      requestMock.mockRejectedValueOnce(error).mockResolvedValueOnce({
        status: 201,
        data: { Status: '201', Data: { id: 2 } },
      });

      const resultado = await service.crearAmparos('amparos-polizas', amparos);

      expect(requestMock).toHaveBeenCalledTimes(2);
      expect(resultado).toEqual({
        status: 206,
        body: {
          Success: true,
          Status: 206,
          Message: 'Algunos amparos no pudieron ser creados',
          Data: {
            creados: [{ id: 2 }],
            errores: [
              { amparo: amparos[0], error: 'amparo_id es obligatorio' },
            ],
          },
        },
      });
    });

    it('rechaza un cuerpo que no sea arreglo sin llamar al CRUD', async () => {
      await expect(
        service.crearAmparos('amparos-polizas', { amparo_id: 1 }),
      ).rejects.toMatchObject({ status: 400 });
      expect(requestMock).not.toHaveBeenCalled();
    });
  });

  it('crear: reenvía el body y conserva el status 206 del CRUD', async () => {
    const body = {
      Success: true,
      Status: 206,
      Data: { creados: [], errores: [] },
    };
    requestMock.mockResolvedValue({ status: 206, data: body });
    const amparos = [{ contrato_general_id: 1, amparo_id: 6602 }];

    const resultado = await service.crear('amparos-polizas', amparos);

    expect(requestMock).toHaveBeenCalledWith({
      method: 'POST',
      url: 'amparos-polizas',
      data: amparos,
    });
    expect(resultado).toEqual({ status: 206, body });
  });

  it('actualizar: PUT a ruta/id y conserva poliza_id en null', async () => {
    requestMock.mockResolvedValue({ status: 200, data: { Success: true } });

    await service.actualizar('amparos-polizas', 3, { poliza_id: null });

    expect(requestMock).toHaveBeenCalledWith({
      method: 'PUT',
      url: 'amparos-polizas/3',
      data: { poliza_id: null },
    });
  });

  it('actualizar: envía poliza_id como { id }', async () => {
    requestMock.mockResolvedValue({ status: 200, data: { Success: true } });

    await service.actualizar('amparos-polizas', 3, { poliza_id: 9 });

    expect(requestMock).toHaveBeenCalledWith({
      method: 'PUT',
      url: 'amparos-polizas/3',
      data: { poliza_id: { id: 9 } },
    });
  });

  it('eliminar: DELETE a ruta/id', async () => {
    requestMock.mockResolvedValue({ status: 200, data: { Success: true } });

    await service.eliminar('amparos-polizas', 5);

    expect(requestMock).toHaveBeenCalledWith({
      method: 'DELETE',
      url: 'amparos-polizas/5',
    });
  });

  it('propaga status y body de un error HTTP del CRUD (404)', async () => {
    const body = { Success: false, Status: 404, Message: 'No encontrado' };
    requestMock.mockRejectedValue(crearErrorAxios(404, body));

    const error = await service.actualizar('polizas', 99, {}).catch((e) => e);

    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(404);
    expect(error.getResponse()).toEqual(body);
  });

  it('no reintenta un GET con 400 del CRUD', async () => {
    requestMock.mockRejectedValue(crearErrorAxios(400, { Status: 400 }));

    await expect(service.consultar('polizas', {})).rejects.toBeInstanceOf(
      HttpException,
    );
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it('reintenta un GET ante 5xx y responde cuando el CRUD se recupera', async () => {
    jest.useFakeTimers();
    requestMock
      .mockRejectedValueOnce(crearErrorAxios(503, {}))
      .mockResolvedValueOnce({ status: 200, data: { Data: [] } });

    const promesa = service.consultar('polizas', {});
    await jest.advanceTimersByTimeAsync(1000);

    await expect(promesa).resolves.toEqual({ status: 200, body: { Data: [] } });
    expect(requestMock).toHaveBeenCalledTimes(2);
  });

  it('no reintenta un POST ante 5xx (evita escrituras duplicadas)', async () => {
    requestMock.mockRejectedValue(crearErrorAxios(500, { Status: 500 }));

    const error = await service.crear('polizas', {}).catch((e) => e);

    expect(error.getStatus()).toBe(500);
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it('error sin respuesta (red/timeout) devuelve 500 con sobre estándar', async () => {
    requestMock.mockRejectedValue(crearErrorAxios());

    const error = await service.crear('polizas', {}).catch((e) => e);

    expect(error.getStatus()).toBe(500);
    expect(error.getResponse()).toEqual({
      Success: false,
      Status: 500,
      Message: 'Error al comunicarse con gestion_contractual_crud',
      Data: null,
    });
  });
});
