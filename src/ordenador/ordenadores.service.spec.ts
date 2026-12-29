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
      config.url.includes('rol-ordenador') ||
      /\/ordenadores\/\d+$/.test(config.url)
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

  // Respuestas ficticias de ordenadores_supervisores.
  const roles = [
    { id: '1', rol: 'RECTOR' },
    { id: '3', rol: 'VICERRECTOR ADMINISTRATIVO Y FINANCIERO' },
    { id: '5', rol: 'DIRECTOR CENTRO DE INVESTIGACIONES' },
  ];
  const ordenadores: Record<string, any> = {
    '3': {
      id: '3',
      rol_id: '5',
      nombre_ordenador: 'Ordenador 2017',
      rol_nombre: 'DIRECTOR CENTRO DE INVESTIGACIONES',
      fecha_inicio: '2017-01-01+00:00',
      fecha_fin: '2017-06-26+00:00',
    },
    '5': {
      id: '5',
      rol_id: '1',
      nombre_ordenador: 'Ordenador Llave Baja',
      rol_nombre: 'RECTOR',
      fecha_inicio: '2025-01-01+00:00',
      fecha_fin: '2025-12-31+00:00',
    },
    '203': {
      id: '203',
      rol_id: '3',
      nombre_ordenador: 'Ordenador Histórico',
      rol_nombre: 'VICERRECTOR ADMINISTRATIVO Y FINANCIERO',
      fecha_inicio: '2024-10-26+00:00',
      fecha_fin: '2026-12-31+00:00',
    },
  };
  const vigenteDelRol3 = {
    id: '250',
    rol_id: '3',
    nombre_ordenador: 'Ordenador Vigente',
    rol_nombre: 'VICERRECTOR ADMINISTRATIVO Y FINANCIERO',
    fecha_inicio: '2027-01-01+00:00',
    fecha_fin: '2028-12-31+00:00',
  };

  const filaCrud = (ordenadorArgoId: number, fechaCreacion: string) =>
    crudMock.mockResolvedValue({
      status: 200,
      data: {
        Data: [
          {
            id: 5,
            contrato_general_id: { id: 42, numero_contrato: null },
            ordenador_argo_id: ordenadorArgoId,
            documento_identidad: '123',
            fecha_creacion: fechaCreacion,
            activo: true,
          },
        ],
      },
    });

  beforeEach(() => {
    ordenadorMidMock.mockImplementation(async (url: string) => {
      if (url.includes('rol-ordenador/actual?rol=3'))
        return { status: 200, data: { Data: [vigenteDelRol3] } };
      if (url.endsWith('/rol-ordenador'))
        return { status: 200, data: { Data: roles } };
      const id = url.match(/\/ordenadores\/(\d+)$/)?.[1];
      if (id && ordenadores[id])
        return { status: 200, data: { Data: ordenadores[id] } };
      throw {
        isAxiosError: true,
        response: { status: 404, data: { Message: 'no encontrado' } },
      };
    });
  });

  it('consulta el ordenador del contrato en /ordenadores y lo completa con el ordenador de ese id', async () => {
    filaCrud(203, '2025-03-10T09:00:00Z');

    const resultado = await service.getSupervisorData(42);

    expect(crudMock).toHaveBeenCalledWith('http://test/v1/ordenadores/', {
      query: 'contrato_general_id.id:42',
      limit: 1,
    });
    expect(ordenadorMidMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/ordenadores\/203$/),
    );
    expect(ordenadorMidMock).not.toHaveBeenCalledWith(
      expect.stringContaining('rol-ordenador/actual'),
    );
    expect(resultado).toEqual({
      id: 5,
      contrato: 42,
      nombre_ordenador: 'Ordenador Histórico',
      rol_ordenador: 'VICERRECTOR ADMINISTRATIVO Y FINANCIERO',
      fecha_incio: '2024-10-26+00:00',
      fecha_fin: '2026-12-31+00:00',
    });
  });

  it('un id que no era de un ordenador vigente al registrar y coincide con un cargo responde el ordenador vigente del cargo', async () => {
    filaCrud(3, '2026-12-22T17:00:00Z');

    const resultado = await service.getSupervisorData(42);

    expect(ordenadorMidMock).toHaveBeenCalledWith(
      expect.stringContaining('rol-ordenador/actual?rol=3'),
    );
    expect(resultado.nombre_ordenador).toBe('Ordenador Vigente');
    expect(resultado.rol_ordenador).toBe(
      'VICERRECTOR ADMINISTRATIVO Y FINANCIERO',
    );
  });

  it('un id que coincide con un cargo es del ordenador si este estaba vigente al registrar', async () => {
    filaCrud(5, '2025-06-01T08:00:00Z');

    const resultado = await service.getSupervisorData(42);

    expect(resultado.nombre_ordenador).toBe('Ordenador Llave Baja');
    expect(ordenadorMidMock).not.toHaveBeenCalledWith(
      expect.stringContaining('rol-ordenador/actual'),
    );
  });

  it('si el ordenador estaba vigente al registrar no consulta /rol-ordenador aunque ese servicio falle', async () => {
    filaCrud(203, '2025-03-10T09:00:00Z');
    ordenadorMidMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/rol-ordenador')) {
        throw { isAxiosError: true, response: { status: 502 } };
      }
      if (/\/ordenadores\/203$/.test(url)) {
        return { status: 200, data: { Data: ordenadores['203'] } };
      }
      throw { isAxiosError: true, response: { status: 404 } };
    });

    const resultado = await service.getSupervisorData(42);

    expect(resultado.nombre_ordenador).toBe('Ordenador Histórico');
    expect(ordenadorMidMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/rol-ordenador'),
    );
  });

  it('responde 404 si el id no es de un ordenador ni de un cargo', async () => {
    filaCrud(999, '2026-12-22T17:00:00Z');

    const error = await service.getSupervisorData(42).catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundException);
  });

  it('responde 404 si el contrato no tiene ordenador, sin consultar ordenadores_supervisores', async () => {
    crudMock.mockResolvedValue({ status: 200, data: { Data: [] } });

    const error = await service.getSupervisorData(42).catch((e) => e);

    // Como en develop, donde el CRUD respondía 404.
    expect(error).toBeInstanceOf(NotFoundException);
    expect(ordenadorMidMock).not.toHaveBeenCalled();
  });
});
