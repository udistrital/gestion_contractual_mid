import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, NotFoundException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CacheModule } from '@nestjs/cache-manager';
import request from 'supertest';
import { AmparosContratosModule } from './../src/amparos-contratos/amparos-contratos.module';
import { AmparosContratosService } from './../src/amparos-contratos/amparos-contratos.service';

describe('AmparosContratosController (e2e)', () => {
  let app: INestApplication;

  const amparosContratosServiceMock = {
    getAmparosByContratoId: jest.fn(),
  };

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              PARAMETROS_CRUD_SERVICE: 'http://parametros.test/v1/',
              // ServiciosModule crea todos los servicios externos: sin estas
              // variables el MID no arranca.
              GESTION_CONTRACTUAL_CRUD_SERVICE: 'http://crud.test/v1/',
              ORDENADOR_SUPERVISOR_MID_SERVICE: 'http://ordenador.test/',
            }),
          ],
        }),
        CacheModule.register({ isGlobal: true, ttl: 14400000 }),
        AmparosContratosModule,
      ],
    })
      .overrideProvider(AmparosContratosService)
      .useValue(amparosContratosServiceMock)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    jest.clearAllMocks();
    await app.close();
  });

  it('/amparos-contratos/:contratoId (GET) devuelve los amparos del contrato', () => {
    const amparosEsperados = [
      { id: 1, contrato_id: 100, amparo_id: 1, amparo: 'Cumplimiento' },
    ];
    amparosContratosServiceMock.getAmparosByContratoId.mockResolvedValue(
      amparosEsperados,
    );

    return request(app.getHttpServer())
      .get('/amparos-contratos/100')
      .expect(200)
      .expect((res) => {
        expect(res.body.Success).toBe(true);
        expect(res.body.Data).toEqual(amparosEsperados);
      });
  });

  it('/amparos-contratos/:contratoId (GET) llama al servicio con el contratoId numérico', () => {
    amparosContratosServiceMock.getAmparosByContratoId.mockResolvedValue([]);

    return request(app.getHttpServer())
      .get('/amparos-contratos/100')
      .expect(200)
      .then(() => {
        expect(
          amparosContratosServiceMock.getAmparosByContratoId,
        ).toHaveBeenCalledWith(100);
      });
  });

  it('/amparos-contratos/:contratoId (GET) devuelve 404 si no hay amparos', () => {
    amparosContratosServiceMock.getAmparosByContratoId.mockRejectedValue(
      new NotFoundException('No se encontraron amparos para el contrato 999'),
    );

    return request(app.getHttpServer())
      .get('/amparos-contratos/999')
      .expect(404);
  });

  it('/amparos-contratos/:contratoId (GET) devuelve 500 ante un error inesperado', () => {
    amparosContratosServiceMock.getAmparosByContratoId.mockRejectedValue(
      new Error('fallo de conexión'),
    );

    return request(app.getHttpServer())
      .get('/amparos-contratos/100')
      .expect(500)
      .expect((res) => {
        expect(res.body.Success).toBe(false);
      });
  });

  it('/amparos-contratos/:contratoId (GET) devuelve el contrato de respuesta completo en el camino feliz', () => {
    const amparosEsperados = [
      { id: 1, contrato_id: 100, amparo_id: 1, amparo: 'Cumplimiento' },
    ];
    amparosContratosServiceMock.getAmparosByContratoId.mockResolvedValue(
      amparosEsperados,
    );

    return request(app.getHttpServer())
      .get('/amparos-contratos/100')
      .expect(200)
      .expect((res) => {
        expect(res.body).toEqual({
          Success: true,
          Status: 200,
          Message: 'Amparos de pólizas encontrados',
          Data: amparosEsperados,
        });
      });
  });

  it('/amparos-contratos/:contratoId (GET) devuelve el contrato de respuesta completo en el error 500', () => {
    amparosContratosServiceMock.getAmparosByContratoId.mockRejectedValue(
      new Error('fallo de conexión'),
    );

    return request(app.getHttpServer())
      .get('/amparos-contratos/100')
      .expect(500)
      .expect((res) => {
        expect(res.body).toEqual({
          Success: false,
          Status: 500,
          Message: 'Error al consultar los amparos',
          Data: null,
        });
      });
  });

  it.each(['abc', '1.5', '10abc'])(
    '/amparos-contratos/%s (GET) con contratoId no entero devuelve 400 sin llamar al servicio',
    (contratoId) => {
      return request(app.getHttpServer())
        .get(`/amparos-contratos/${contratoId}`)
        .expect(400)
        .then(() => {
          expect(
            amparosContratosServiceMock.getAmparosByContratoId,
          ).not.toHaveBeenCalled();
        });
    },
  );
});