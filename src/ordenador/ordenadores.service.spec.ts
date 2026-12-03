import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { OrdenadoresService } from './ordenadores.service';
import { SERVICIOS_EXTERNOS } from '../services/servicios.module';

jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('OrdenadoresService', () => {
  let service: OrdenadoresService;
  let crudMock: jest.Mock;
  let ordenadorMidMock: jest.Mock;

  beforeEach(async () => {
    crudMock = jest.fn();
    ordenadorMidMock = jest.fn();
    // La capa de servicios hace cada petición con axios.request y la URL
    // completa. Se separan el CRUD y ordenadores_supervisores por la ruta.
    mockedAxios.request = jest.fn((config: any) =>
      config.url.includes('rol-ordenador')
        ? ordenadorMidMock(config.url)
        : crudMock(config.url, config.params),
    ) as any;
    mockedAxios.isAxiosError.mockImplementation(
      (error: any): error is any => !!error?.isAxiosError,
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdenadoresService,
        ...SERVICIOS_EXTERNOS,
        { provide: ConfigService, useValue: { get: () => 'http://test/' } },
      ],
    }).compile();

    service = module.get<OrdenadoresService>(OrdenadoresService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('consulta el ordenador del contrato en /ordenadores y lo completa con ordenadores_supervisores', async () => {
    crudMock.mockResolvedValue({
      status: 200,
      data: {
        Data: [
          {
            id: 5,
            contrato_general_id: { id: 42, numero_contrato: null },
            ordenador_argo_id: 77,
            documento_identidad: '123',
            activo: true,
          },
        ],
      },
    });
    ordenadorMidMock.mockResolvedValue({
      status: 200,
      data: {
        Data: [
          {
            nombre_ordenador: 'Ana Pérez',
            rol_nombre: 'Rector',
            fecha_inicio: '2026-01-01',
            fecha_fin: '2026-12-31',
          },
        ],
      },
    });

    const resultado = await service.getSupervisorData(42);

    expect(crudMock).toHaveBeenCalledWith('http://test/v1/ordenadores/', {
      query: 'contrato_general_id.id:42',
      limit: 1,
    });
    expect(ordenadorMidMock).toHaveBeenCalledWith(
      expect.stringContaining('rol-ordenador/actual?rol=77'),
    );
    expect(resultado).toEqual({
      id: 5,
      contrato: 42,
      nombre_ordenador: 'Ana Pérez',
      rol_ordenador: 'Rector',
      fecha_incio: '2026-01-01',
      fecha_fin: '2026-12-31',
    });
  });

  it('responde 404 si el contrato no tiene ordenador, sin consultar ordenadores_supervisores', async () => {
    crudMock.mockResolvedValue({ status: 200, data: { Data: [] } });

    const error = await service.getSupervisorData(42).catch((e) => e);

    // Como en develop, donde el CRUD respondía 404.
    expect(error).toBeInstanceOf(NotFoundException);
    expect(ordenadorMidMock).not.toHaveBeenCalled();
  });
});
