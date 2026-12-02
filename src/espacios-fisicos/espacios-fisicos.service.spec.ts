import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import {
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import { firstValueFrom, lastValueFrom, Observable, of, throwError } from 'rxjs';
import { EspaciosFisicosService } from './espacios-fisicos.service';
import { SERVICIOS_EXTERNOS } from '../services/servicios.module';

const OIKOS = 'http://oikos.test/v2/';
const SEDES = [
  { Id: 10, Nombre: 'Sede Calle 40' },
  { Id: 11, Nombre: 'Sede Macarena' },
];
const asignacion = (espacioId: number) => ({
  Id: espacioId * 100,
  DependenciaId: { Id: 20, Nombre: 'Facultad de Ingeniería' },
  EspacioFisicoId: { Id: espacioId },
});
const errorAxios = (status: number) =>
  new AxiosError('Oikos falló', String(status), undefined, undefined, {
    status,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: {},
  });

// La capa de servicios hace la petición con axios.request y la URL completa.
// Cada prueba define la respuesta de Oikos en http.get (como Observable) y aquí
// se entrega a axios como promesa, con status 200 en los éxitos.
const simularOikos = (http: { get: jest.Mock }) =>
  jest
    .spyOn(axios, 'request')
    .mockImplementation(async ({ url }: { url?: string }) => ({
      status: 200,
      ...(await lastValueFrom(http.get(url) as Observable<any>)),
    }));

afterEach(() => jest.restoreAllMocks());

describe('EspaciosFisicosService.obtenerDependenciaPorId', () => {
  let service: EspaciosFisicosService;
  let http: { get: jest.Mock };

  // La primera llamada son las asignaciones de la dependencia y la segunda las sedes.
  const responder = (asignaciones: unknown, sedes: unknown = { data: SEDES }) =>
    http.get.mockImplementation((url: string) => {
      const respuesta = url.includes('asignacion_espacio_fisico_dependencia')
        ? asignaciones
        : sedes;
      return respuesta instanceof Error
        ? throwError(() => respuesta)
        : of(respuesta);
    });

  beforeEach(async () => {
    http = { get: jest.fn() };
    simularOikos(http);
    const modulo = await Test.createTestingModule({
      providers: [
        EspaciosFisicosService,
        ...SERVICIOS_EXTERNOS,
        {
          provide: ConfigService,
          useValue: {
            get: (llave: string) =>
              llave === 'oikos.espaciosFisicosEndpoint' ? OIKOS : 38,
          },
        },
      ],
    }).compile();
    service = modulo.get(EspaciosFisicosService);
  });

  it('dependencia con una sede: nombre y la sede', async () => {
    responder({ data: [asignacion(10)] });
    await expect(
      firstValueFrom(service.obtenerDependenciaPorId('20')),
    ).resolves.toEqual({
      id: 20,
      nombre: 'Facultad de Ingeniería',
      sedes: [{ id: 10, nombre: 'Sede Calle 40' }],
    });
    const [urlAsignaciones] = http.get.mock.calls.map(([url]) =>
      decodeURIComponent(url),
    );
    expect(urlAsignaciones).toContain('query=DependenciaId:20,Activo:true');
    expect(urlAsignaciones).toContain('limit=0');
  });

  it('dependencia con varias sedes: todas, ordenadas por nombre, sin espacios que no son sede', async () => {
    responder({ data: [asignacion(11), asignacion(10), asignacion(999)] });
    const dependencia = await firstValueFrom(
      service.obtenerDependenciaPorId('20'),
    );
    expect(dependencia.sedes).toEqual([
      { id: 10, nombre: 'Sede Calle 40' },
      { id: 11, nombre: 'Sede Macarena' },
    ]);
  });

  it('dependencia inexistente ([{}] de Oikos): 404', async () => {
    responder({ data: [{}] });
    await expect(
      firstValueFrom(service.obtenerDependenciaPorId('77')),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('sin sedes activas (404 de Oikos en sedes): la dependencia sale sin sedes', async () => {
    responder({ data: [asignacion(10)] }, errorAxios(404));
    const dependencia = await firstValueFrom(
      service.obtenerDependenciaPorId('20'),
    );
    expect(dependencia.sedes).toEqual([]);
  });

  it('Oikos caído: error claro', async () => {
    responder(errorAxios(503));
    const error = await firstValueFrom(
      service.obtenerDependenciaPorId('20'),
    ).catch((e) => e);
    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect(error.message).toContain('Error en la comunicación con el servicio');
  });
});

describe('EspaciosFisicosService.obtenerTodasLasDependencias', () => {
  let service: EspaciosFisicosService;
  let http: { get: jest.Mock };

  beforeEach(async () => {
    http = { get: jest.fn() };
    simularOikos(http);
    const modulo = await Test.createTestingModule({
      providers: [
        EspaciosFisicosService,
        ...SERVICIOS_EXTERNOS,
        {
          provide: ConfigService,
          useValue: {
            get: (llave: string) =>
              llave === 'oikos.espaciosFisicosEndpoint' ? OIKOS : 38,
          },
        },
      ],
    }).compile();
    service = modulo.get(EspaciosFisicosService);
  });

  it('solo activas, en {id, nombre} y ordenadas por nombre', async () => {
    http.get.mockReturnValue(
      of({
        data: [
          { Id: 21, Nombre: 'Oficina Asesora Jurídica' },
          { Id: 20, Nombre: 'Facultad de Ingeniería' },
        ],
      }),
    );
    await expect(
      firstValueFrom(service.obtenerTodasLasDependencias()),
    ).resolves.toEqual([
      { id: 20, nombre: 'Facultad de Ingeniería' },
      { id: 21, nombre: 'Oficina Asesora Jurídica' },
    ]);
    const url = decodeURIComponent(http.get.mock.calls[0][0]);
    expect(url).toContain(`${OIKOS}dependencia?`);
    expect(url).toContain('query=Activo:true');
    expect(url).toContain('limit=0');
  });

  it('sin resultados ([{}] de Oikos): lista vacía', async () => {
    http.get.mockReturnValue(of({ data: [{}] }));
    await expect(
      firstValueFrom(service.obtenerTodasLasDependencias()),
    ).resolves.toEqual([]);
  });

  it('Oikos caído: error claro', async () => {
    http.get.mockReturnValue(throwError(() => errorAxios(503)));
    const error = await firstValueFrom(
      service.obtenerTodasLasDependencias(),
    ).catch((e) => e);
    expect(error).toBeInstanceOf(InternalServerErrorException);
  });
});
