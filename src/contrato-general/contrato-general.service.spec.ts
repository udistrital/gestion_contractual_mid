import { BadRequestException, HttpException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { ContratoGeneralService } from './contrato-general.service';
import { ParametroService } from '../parametro/parametro.service';
import { ParametroBase } from '../interfaces/responses.interface';
import { SERVICIOS_EXTERNOS } from '../services/servicios.module';

jest.mock('axios');
// conf.ts importa 'src/environments/environment' y jest no resuelve la ruta absoluta 'src/'.
// Los estados que Parámetros aún no crea están en 0; con ids simulados la máquina de estados
// tiene las filas de Rectoría que los usan, entre ellas el cierre automático (C17).
jest.mock(
  'src/environments/environment',
  () => {
    const { environment } = jest.requireActual('../environments/environment');
    return {
      environment: {
        ...environment,
        ESTADOS_INTERNOS: {
          ...environment.ESTADOS_INTERNOS,
          ENVIADO_SIN_APROBACION: 99998,
          EN_REVISION_CONTRAPARTES: 99997,
          MINUTA_APROBADA: 99996,
          // IDEXUD (matriz v5): estados nuevos aún sin id en Parámetros.
          EN_REVISION_SUPERVISOR: 99001,
          APROBADO_SUPERVISOR: 99002,
          EN_REVISION_ABOGADO: 99003,
          APROBADO_ABOGADO: 99004,
          FIRMADO_JEFE: 99005,
          EN_VALIDACION_FIRMA_SUPERVISOR: 99006,
          VALIDADA_SUPERVISOR: 99007,
        },
      },
    };
  },
  { virtual: true },
);

const mockedAxios = axios as jest.Mocked<typeof axios>;

function crearMapa(
  entradas: Array<[number, string]>,
): Map<number, ParametroBase> {
  return new Map(
    entradas.map(([Id, Nombre]) => [
      Id,
      { Id, Nombre, Descripcion: '', CodigoAbreviacion: '' },
    ]),
  );
}

function crearParametrosIndexados(): Map<number, Map<number, ParametroBase>> {
  return new Map([
    [112, crearMapa([[6540, 'Prestación de servicios']])],
    [120, crearMapa([[5, 'Persona natural']])],
    [
      122,
      new Map([
        [6634, { Id: 6634, Nombre: 'Peso Colombiano', Descripcion: '', CodigoAbreviacion: 'COP' }],
        [6635, { Id: 6635, Nombre: 'Dólar Estadounidense', Descripcion: '', CodigoAbreviacion: 'USD' }],
      ]),
    ],
    [123, crearMapa([[301, 'Funcionamiento']])],
    [125, crearMapa([[300, 'Propios']])],
    [127, crearMapa([[302, 'Transferencia']])],
    [132, crearMapa([[10, 'Natural']])],
    [137, crearMapa([[1, 'Por suscribir']])],
    [146, crearMapa([[6818, '01 - Rectoría'], [6819, '02 - IDEXUD']])],
    // Vigencias (tipo 121): el Nombre es el año.
    [
      121,
      crearMapa([
        [9000, '2025'],
        [9001, '2026'],
      ]),
    ],
  ]);
}

describe('ContratoGeneralService', () => {
  let service: ContratoGeneralService;
  let crudGetMock: jest.Mock;
  let crudPutMock: jest.Mock;
  let crudPostMock: jest.Mock;
  let conteoPostMock: jest.Mock;
  let getParametrosIndexados: jest.Mock;

  beforeEach(async () => {
    crudGetMock = jest.fn();
    crudPutMock = jest.fn();
    crudPostMock = jest.fn();
    getParametrosIndexados = jest
      .fn()
      .mockResolvedValue(crearParametrosIndexados());

    conteoPostMock = jest.fn();
    mockedAxios.isAxiosError = jest.fn(
      (error: any) => !!error?.isAxiosError,
    ) as any;
    // La capa de servicios hace cada petición con axios.request y la URL
    // completa (host + v1 + endpoint). Se pasa al mock del método y de ahí al
    // del recurso: CRUD (ruta relativa), conteos del CRUD (URL completa) y
    // proveedores_mid.
    mockedAxios.request = jest.fn(({ method, url, data, ...config }: any) =>
      method === 'post' || method === 'put'
        ? mockedAxios[method](url, data, config)
        : mockedAxios[method](url, config),
    ) as any;
    const CRUD = 'http://test/v1/';
    const relativa = (url: string) => url.substring(CRUD.length);
    const comoAxios = async (respuesta: any) => ({
      status: 200,
      ...(await respuesta),
    });
    mockedAxios.get = jest.fn((url: string, config?: any) =>
      url.includes('contratistas?')
        ? comoAxios({
            data: {
              Data: { proveedor: { nombre_completo_proveedor: 'Proveedor' } },
            },
          })
        : comoAxios(
            config?.params
              ? crudGetMock(relativa(url), { params: config.params })
              : crudGetMock(relativa(url)),
          ),
    ) as any;
    mockedAxios.put = jest.fn((url: string, body: any) =>
      comoAxios(crudPutMock(relativa(url), body)),
    ) as any;
    mockedAxios.post = jest.fn((url: string, body: any) =>
      comoAxios(
        url.includes('/conteo-')
          ? conteoPostMock(url, body)
          : crudPostMock(relativa(url), body),
      ),
    ) as any;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ContratoGeneralService,
        ...SERVICIOS_EXTERNOS,
        { provide: ConfigService, useValue: { get: () => 'http://test/v1/' } },
        { provide: ParametroService, useValue: { getParametrosIndexados } },
      ],
    }).compile();

    service = module.get<ContratoGeneralService>(ContratoGeneralService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getContratoTransformed', () => {
    it('reemplaza los ids paramétricos por su nombre', async () => {
      crudGetMock.mockResolvedValue({
        data: {
          Data: {
            id: 1,
            tipo_contrato_id: 6540,
            estados: { estado_parametro_id: 1 },
            contratista: { tipo_persona_id: 10, numero_documento: '123' },
          },
        },
      });

      const result = await service.getContratoTransformed(1);

      expect(result).toEqual({
        id: 1,
        tipo_contrato_id: 'Prestación de servicios',
        estados: { estado_parametro_id: 'Por suscribir' },
        contratista: {
          tipo_persona_id: 'Natural',
          numero_documento: '123',
          nombre: 'Proveedor',
        },
      });
    });

    it('conserva el id cuando no existe en los parámetros, sin fallar', async () => {
      crudGetMock.mockResolvedValue({
        data: {
          Data: {
            id: 1,
            tipo_contrato_id: 1234,
            estados: { estado_parametro_id: 999 },
            contratista: { tipo_persona_id: 77 },
          },
        },
      });

      const result = await service.getContratoTransformed(1);

      expect(result).toEqual({
        id: 1,
        tipo_contrato_id: 1234,
        estados: { estado_parametro_id: 999 },
        contratista: { tipo_persona_id: 77 },
      });
    });

    it('no falla cuando estado_parametro_id y tipo_persona_id vienen null o undefined', async () => {
      crudGetMock.mockResolvedValue({
        data: {
          Data: {
            id: 1,
            tipo_contrato_id: null,
            estados: { motivo: 'sin estado' },
            contratista: { tipo_persona_id: null },
          },
        },
      });

      const result = await service.getContratoTransformed(1);

      expect(result).toEqual({
        id: 1,
        tipo_contrato_id: null,
        estados: { motivo: 'sin estado' },
        contratista: { tipo_persona_id: null },
      });
    });

    it('consulta todos los tipos del mapa de parámetros como texto', async () => {
      crudGetMock.mockResolvedValue({ data: { Data: { id: 1 } } });

      await service.getContratoTransformed(1);

      expect(getParametrosIndexados).toHaveBeenCalledWith([
        '111',
        '112',
        '113',
        '114',
        '115',
        '116',
        '117',
        '120',
        '122',
        '123',
        '124',
        '125',
        '126',
        '127',
        '146',
        '137',
        '132',
      ]);
    });
  });

  describe('getContratoTransformed con la respuesta del CRUD', () => {
    it('consulta contratos-generales y conserva la forma que usan los consumidores', async () => {
      crudGetMock.mockResolvedValue({
        data: {
          Data: {
            id: 1,
            tipo_contrato_id: 6540,
            fecha_inicial: '2026-02-01T00:00:00Z',
            fecha_final: null,
            fecha_suscripcion_estudio: '2026-01-15T00:00:00Z',
            origen_presupuesto_id: 300,
            vigencia_id: 7001,
          },
        },
      });

      const result = await service.getContratoTransformed(1, true);

      expect(crudGetMock).toHaveBeenCalledWith('contratos-generales/1');
      expect(result).toEqual({
        id: 1,
        tipo_contrato_id: 6540,
        tipo_contrato: 'Prestación de servicios',
        fecha_inicial: '2026-02-01',
        fecha_final: null,
        fecha_suscripcion_estudios: '2026-01-15',
        origen_presupuestos_id: 300,
        origen_presupuestos: 'Propios',
        vigencia_id: 7001,
      });
    });

    it('con ids el estado conserva su id y el nombre va en estado_parametro; sin ids el nombre reemplaza al id', async () => {
      const contrato = () => ({
        data: {
          Data: {
            id: 1,
            estados: { estado_parametro_id: 1, estado_interno_parametro_id: 55 },
          },
        },
      });

      crudGetMock.mockResolvedValue(contrato());
      const conIds = await service.getContratoTransformed(1, true);
      expect(conIds.estados).toEqual({
        estado_parametro_id: 1,
        estado_parametro: 'Por suscribir',
        estado_interno_parametro_id: 55,
      });

      crudGetMock.mockResolvedValue(contrato());
      const sinIds = await service.getContratoTransformed(1);
      expect(sinIds.estados).toEqual({
        estado_parametro_id: 'Por suscribir',
        estado_interno_parametro_id: 55,
      });
    });

    it('resuelve los campos cuyo nombre estaba mal en el mapa de parámetros', async () => {
      crudGetMock.mockResolvedValue({
        data: {
          Data: {
            id: 1,
            tipo_gasto_id: 301,
            medio_pago_id: 302,
            clase_proveedor_id: 5,
          },
        },
      });

      const result = await service.getContratoTransformed(1, true);

      expect(result).toEqual({
        id: 1,
        tipo_gasto_id: 301,
        tipo_gasto: 'Funcionamiento',
        medio_pago_id: 302,
        medio_pago: 'Transferencia',
        clase_proveedor_id: 5,
        clase_proveedor: 'Persona natural',
      });
    });
  });

  describe('conteos del CRUD', () => {
    const respuestaConteo = (Data: number, Status: number | string = 200) => ({
      data: { Success: true, Status, Data },
    });

    it.each([200, '200'])(
      'toma el conteo con Status %p del CRUD',
      async (Status) => {
        conteoPostMock = jest
          .fn()
          .mockResolvedValue(respuestaConteo(4, Status));
        await expect(
          service.obtenerConteo({ vigencia_id: 9001 }, 'conteo-numero-contrato'),
        ).resolves.toBe(4);
      },
    );

    it.each([206, '400'])(
      'con Status %p no toma el conteo',
      async (Status) => {
        conteoPostMock = jest
          .fn()
          .mockResolvedValue(respuestaConteo(4, Status));
        await expect(
          service.obtenerConteo({ vigencia_id: 9001 }, 'conteo-numero-contrato'),
        ).resolves.toBeNull();
      },
    );

    it('generarConsecutivo llama a la ruta nueva con unidad y vigencia como enteros', async () => {
      conteoPostMock = jest.fn().mockResolvedValue(respuestaConteo(4));

      const consecutivo = await service.generarConsecutivo({
        unidad_ejecutora_id: '6818',
        vigencia_id: '9001',
      });

      expect(consecutivo).toBe('5');
      expect(conteoPostMock).toHaveBeenCalledWith(
        'http://test/v1/contratos-generales/conteo-consecutivo',
        { unidad_ejecutora_id: 6818, vigencia_id: 9001 },
      );
    });

    it('generarNumeroContrato envía solo vigencia_id y arma prefijo + conteo + 1', async () => {
      conteoPostMock = jest.fn().mockResolvedValue(respuestaConteo(2));

      const numero = await service.generarNumeroContrato({
        unidad_ejecutora_id: '6819',
        vigencia_id: '9001',
        estado: '6774',
      });

      expect(numero).toBe('ID-3');
      expect(conteoPostMock).toHaveBeenCalledWith(
        'http://test/v1/contratos-generales/conteo-numero-contrato',
        { unidad_ejecutora_id: 6819, vigencia_id: 9001, estado: 6774 },
      );
    });

    it('generarNumeroContrato resuelve el prefijo dinámicamente desde Parámetros para unidades dinámicas', async () => {
      conteoPostMock = jest.fn().mockResolvedValue(respuestaConteo(4));
      const mapaConUnidadDinamica = crearParametrosIndexados();
      mapaConUnidadDinamica.set(
        146,
        new Map([
          [
            6820,
            {
              Id: 6820,
              Nombre: 'Facultad de Artes',
              Descripcion: '',
              CodigoAbreviacion: 'FAG',
            },
          ],
        ]),
      );
      getParametrosIndexados.mockResolvedValue(mapaConUnidadDinamica);

      const numero = await service.generarNumeroContrato({
        unidad_ejecutora_id: '6820',
        vigencia_id: '9001',
        estado: '6774',
      });

      expect(numero).toBe('FAG-5');
    });

    it('arma la ruta del conteo con la base que termina en /v1, sin barra final', async () => {
      conteoPostMock = jest.fn().mockResolvedValue(respuestaConteo(4));
      (service as any).gestionContractualCrud.configService.get = () =>
        'http://test/v1';

      await service.generarConsecutivo({
        unidad_ejecutora_id: '6818',
        vigencia_id: 9001,
      });

      expect(conteoPostMock).toHaveBeenCalledWith(
        'http://test/v1/contratos-generales/conteo-consecutivo',
        { unidad_ejecutora_id: 6818, vigencia_id: 9001 },
      );
    });

    it.each([undefined, null, '', 'abc', '2026.5', 0, -1])(
      'responde 400 con vigencia_id %p sin llamar al CRUD',
      async (vigencia_id) => {
        conteoPostMock = jest.fn();

        await expect(
          service.generarConsecutivo({ unidad_ejecutora_id: 6818, vigencia_id }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          service.generarNumeroContrato({
            unidad_ejecutora_id: 6818,
            vigencia_id,
            estado: 6774,
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(conteoPostMock).not.toHaveBeenCalled();
      },
    );

    it('generarConsecutivo falla cuando el CRUD responde 400', async () => {
      conteoPostMock = jest.fn().mockRejectedValue(new Error('400'));

      await expect(
        service.generarConsecutivo({ unidad_ejecutora_id: 6818, vigencia_id: 9001 }),
      ).rejects.toThrow('Error al obtener el conteo de los contratos');
    });
  });

  describe('registrarEstado', () => {
    const SUSCRITO = 6774;
    const POR_SUSCRIBIR = 6773;
    const {
      BORRADOR,
      EN_REVISION_JEFE,
      EN_FIRMA_CONTRATISTA,
      FIRMADO_CONTRATISTA,
      EN_REVISION_SUPERVISOR,
      EN_VALIDACION_FIRMA_SUPERVISOR,
    } = {
      BORRADOR: 6799,
      EN_REVISION_JEFE: 6800,
      EN_FIRMA_CONTRATISTA: 6802,
      FIRMADO_CONTRATISTA: 6804,
      EN_REVISION_SUPERVISOR: 99001,
      EN_VALIDACION_FIRMA_SUPERVISOR: 99006,
    };
    // IDEXUD (E7): con la firma del contratista pasa a SUSCRITO.
    const cambio = {
      estado_parametro_id: SUSCRITO,
      estado_interno_parametro_id: FIRMADO_CONTRATISTA,
      usuario_id: 7,
      usuario_rol: 'PROVEEDOR',
    };
    const contrato = (extra: Record<string, unknown> = {}) => ({
      data: {
        Data: { id: 42, unidad_ejecutora_id: 6819, vigencia_id: 9001, numero_contrato: null, ...extra },
      },
    });
    // El MID lee el contrato y su estado interno actual (por defecto EN_FIRMA_CONTRATISTA).
    const responder = (
      extra: Record<string, unknown> = {},
      actual: number | null = EN_FIRMA_CONTRATISTA,
    ) =>
      crudGetMock.mockImplementation(async (url: string) =>
        url === 'estados-contrato/'
          ? {
              data: {
                Data:
                  actual === null
                    ? []
                    : [{ estado_interno_parametro_id: actual, actual: true }],
              },
            }
          : contrato(extra),
      );
    // La numeración de unidades sin flujo se prueba sin la máquina de estados.
    const sinValidarFlujo = () =>
      jest
        .spyOn(service as any, 'validarTransicion')
        .mockReturnValue(undefined);
    const FECHA_DEL_DIA = expect.stringMatching(
      /^\d{4}-\d{2}-\d{2}T00:00:00Z$/,
    );
    const errorCrud = (status: number) =>
      Object.assign(new Error(String(status)), {
        isAxiosError: true,
        response: { status, data: { Status: String(status), Message: 'error' } },
      });

    beforeEach(() => {
      crudPutMock.mockResolvedValue({ data: { Data: { id: 42 } } });
      crudPostMock.mockResolvedValue({ data: { Data: { id: 3, actual: true } } });
      conteoPostMock = jest
        .fn()
        .mockResolvedValue({ data: { Success: true, Status: '200', Data: 2 } });
    });

    it('un estado que no es SUSCRITO solo se registra', async () => {
      // E2 de IDEXUD: el abogado(a) envía la minuta a revisión del supervisor.
      const aprobar = {
        ...cambio,
        estado_parametro_id: POR_SUSCRIBIR,
        estado_interno_parametro_id: EN_REVISION_SUPERVISOR,
        usuario_rol: 'ABOGADO_CONTRATACION_IDEXUD',
      };
      responder({}, BORRADOR);

      const resultado = await service.registrarEstado(42, aprobar);

      expect(resultado).toEqual({ estado: { id: 3, actual: true }, numero_contrato: null });
      expect(conteoPostMock).not.toHaveBeenCalled();
      expect(crudPutMock).not.toHaveBeenCalled();
      expect(crudPostMock).toHaveBeenCalledWith('estados-contrato/', {
        ...aprobar,
        contrato_general_id: { id: 42 },
      });
    });

    it('al pasar a SUSCRITO sin número, lo calcula y lo guarda antes del estado', async () => {
      responder();
      const orden: string[] = [];
      crudPutMock.mockImplementation(async () => (orden.push('put'), { data: {} }));
      crudPostMock.mockImplementation(async () => (orden.push('estado'), { data: { Data: { id: 3 } } }));

      const resultado = await service.registrarEstado(42, cambio);

      expect(conteoPostMock).toHaveBeenCalledWith(
        'http://test/v1/contratos-generales/conteo-numero-contrato',
        { unidad_ejecutora_id: 6819, vigencia_id: 9001, estado: SUSCRITO },
      );
      expect(crudPutMock).toHaveBeenCalledWith('contratos-generales/42', {
        numero_contrato: 'ID-3',
        fecha_suscripcion: FECHA_DEL_DIA,
      });
      // El mock no avanza el estado actual, así que el MID no escribe E9 (se prueba aparte).
      expect(orden).toEqual(['put', 'estado']);
      expect(resultado.numero_contrato).toBe('ID-3');
    });

    it('si el contrato ya tiene número no genera otro', async () => {
      responder({ numero_contrato: 'ID-1' });

      const resultado = await service.registrarEstado(42, cambio);

      expect(resultado.numero_contrato).toBe('ID-1');
      expect(conteoPostMock).not.toHaveBeenCalled();
      expect(crudPutMock).toHaveBeenCalledTimes(1);
      expect(crudPutMock).toHaveBeenCalledWith('contratos-generales/42', {
        fecha_suscripcion: FECHA_DEL_DIA,
      });
      expect(crudPostMock).toHaveBeenCalledTimes(1);
    });

    it('al pasar a SUSCRITO con una unidad dinámica, resuelve el prefijo desde Parámetros', async () => {
      const mapaConUnidad = crearParametrosIndexados();
      mapaConUnidad.set(
        146,
        new Map([
          [
            6820,
            {
              Id: 6820,
              Nombre: 'Facultad de Artes',
              Descripcion: '',
              CodigoAbreviacion: 'FAG',
            },
          ],
        ]),
      );
      getParametrosIndexados.mockResolvedValue(mapaConUnidad);
      sinValidarFlujo();

      crudGetMock.mockResolvedValue(contrato({ unidad_ejecutora_id: 6820 }));
      const resultado = await service.registrarEstado(42, cambio);

      expect(resultado.numero_contrato).toBe('FAG-3');
      expect(crudPutMock).toHaveBeenCalledWith('contratos-generales/42', {
        numero_contrato: 'FAG-3',
        fecha_suscripcion: FECHA_DEL_DIA,
      });
    });

    it('responde 400 si la unidad existe en Parámetros pero no tiene CodigoAbreviacion', async () => {
      const mapaConUnidadSinCodigo = crearParametrosIndexados();
      mapaConUnidadSinCodigo.set(
        146,
        new Map([
          [
            6825,
            {
              Id: 6825,
              Nombre: 'Unidad Sin Abreviacion',
              Descripcion: '',
              CodigoAbreviacion: '',
            },
          ],
        ]),
      );
      getParametrosIndexados.mockResolvedValue(mapaConUnidadSinCodigo);
      sinValidarFlujo();
      crudGetMock.mockResolvedValue(contrato({ unidad_ejecutora_id: 6825 }));

      await expect(service.registrarEstado(42, cambio)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(crudPutMock).not.toHaveBeenCalled();
      expect(crudPostMock).not.toHaveBeenCalled();
    });

    it.each([
      ['sin vigencia_id', { vigencia_id: null }],
      ['con una unidad sin prefijo', { unidad_ejecutora_id: 9999 }],
    ])('responde 400 %s, sin escribir en el CRUD', async (_caso, extra) => {
      sinValidarFlujo();
      crudGetMock.mockResolvedValue(contrato(extra));

      await expect(service.registrarEstado(42, cambio)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(crudPutMock).not.toHaveBeenCalled();
      expect(crudPostMock).not.toHaveBeenCalled();
    });

    it('si el número choca (409) recalcula y reintenta una vez con el siguiente', async () => {
      responder();
      crudPutMock.mockRejectedValueOnce(errorCrud(409)).mockResolvedValueOnce({ data: {} });

      const resultado = await service.registrarEstado(42, cambio);

      expect(crudPutMock).toHaveBeenNthCalledWith(1, 'contratos-generales/42', {
        numero_contrato: 'ID-3',
        fecha_suscripcion: FECHA_DEL_DIA,
      });
      expect(crudPutMock).toHaveBeenNthCalledWith(2, 'contratos-generales/42', {
        numero_contrato: 'ID-4',
        fecha_suscripcion: FECHA_DEL_DIA,
      });
      expect(resultado.numero_contrato).toBe('ID-4');
    });

    it('si choca dos veces responde 409 y no registra el estado', async () => {
      responder();
      crudPutMock.mockRejectedValue(errorCrud(409));

      const error = await service.registrarEstado(42, cambio).catch((e) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect(error.getStatus()).toBe(409);
      expect(crudPutMock).toHaveBeenCalledTimes(2);
      expect(crudPostMock).not.toHaveBeenCalled();
    });

    it('si falla el estado después de guardar el número, propaga el error del CRUD', async () => {
      responder();
      crudPostMock.mockRejectedValue(errorCrud(500));

      const error = await service.registrarEstado(42, cambio).catch((e) => e);

      expect(error.getStatus()).toBe(500);
      expect(crudPutMock).toHaveBeenCalledTimes(1);
    });

    it('un contrato inexistente responde 404', async () => {
      crudGetMock.mockRejectedValue(errorCrud(404));

      const error = await service.registrarEstado(99, cambio).catch((e) => e);

      expect(error.getStatus()).toBe(404);
    });

    describe('fecha_suscripcion al pasar a SUSCRITO', () => {
      const RECTORIA = 6818;
      const IDEXUD = 6819;
      const APROBADO_JEFE = 6809;
      const ENVIADO_SIN_APROBACION = 99998;
      const CONTRAPARTES = 99997;
      const EN_FIRMA_ORDENADOR = 6801;
      const EN_REVISION_JEFE_IDEXUD = 6800;
      const FIRMADO_JEFE = 99005;
      const RECHAZADO = 6803;
      const DIA = '2026-12-29T00:00:00Z';
      // 2026-12-29 en Bogotá (UTC-5), 2026-12-30 en UTC.
      const AHORA = new Date('2026-12-30T03:30:00Z');
      const aprobarJefe = {
        estado_parametro_id: SUSCRITO,
        estado_interno_parametro_id: CONTRAPARTES,
        usuario_id: 5,
        usuario_rol: 'JEFE_CONTRATACION_RECTOR',
      };

      // Contrato y estado actual (interno y general) en el CRUD; `llamadas` guarda el orden de las escrituras.
      let llamadas: string[];
      const crud = (
        unidad: number,
        actual: number,
        general: number,
        extra: Record<string, unknown> = {},
      ) => {
        llamadas = [];
        crudGetMock.mockImplementation(async (url: string) =>
          url === 'estados-contrato/'
            ? {
                data: {
                  Data: [
                    {
                      id: 9,
                      estado_interno_parametro_id: actual,
                      estado_parametro_id: general,
                      actual: true,
                    },
                  ],
                },
              }
            : contrato({ unidad_ejecutora_id: unidad, ...extra }),
        );
        crudPutMock.mockImplementation(async (url: string, cuerpo: any) => {
          llamadas.push(`put ${Object.keys(cuerpo).sort().join(',')}`);
          return { data: { Data: { id: 42 } } };
        });
        crudPostMock.mockImplementation(async (_url: string, cuerpo: any) => {
          llamadas.push(`post ${cuerpo.estado_interno_parametro_id}`);
          return { data: { Data: { id: 10, actual: true } } };
        });
      };

      beforeEach(() => jest.useFakeTimers({ now: AHORA, advanceTimers: true }));
      afterEach(() => jest.useRealTimers());

      it('Rectoría (C7): el envío a firma del jefe guarda el número y la fecha del día en Bogotá en un solo PUT, antes del estado', async () => {
        crud(RECTORIA, APROBADO_JEFE, POR_SUSCRIBIR);

        const resultado = await service.registrarEstado(42, aprobarJefe);

        expect(crudPutMock).toHaveBeenCalledTimes(1);
        expect(crudPutMock).toHaveBeenCalledWith('contratos-generales/42', {
          numero_contrato: '3',
          fecha_suscripcion: DIA,
        });
        expect(llamadas).toEqual([
          'put fecha_suscripcion,numero_contrato',
          `post ${CONTRAPARTES}`,
        ]);
        expect(resultado.numero_contrato).toBe('3');
      });

      it('Rectoría (C8): continuar sin visto bueno también la guarda', async () => {
        crud(RECTORIA, ENVIADO_SIN_APROBACION, POR_SUSCRIBIR);

        await service.registrarEstado(42, aprobarJefe);

        expect(crudPutMock).toHaveBeenCalledWith('contratos-generales/42', {
          numero_contrato: '3',
          fecha_suscripcion: DIA,
        });
      });

      it('rechazado y aprobado otra vez: actualiza la fecha y conserva el número', async () => {
        crud(RECTORIA, APROBADO_JEFE, POR_SUSCRIBIR, {
          numero_contrato: '7',
          fecha_suscripcion: '2026-12-20T00:00:00Z',
        });

        const resultado = await service.registrarEstado(42, aprobarJefe);

        expect(conteoPostMock).not.toHaveBeenCalled();
        expect(crudPutMock).toHaveBeenCalledTimes(1);
        expect(crudPutMock).toHaveBeenCalledWith('contratos-generales/42', {
          fecha_suscripcion: DIA,
        });
        expect(llamadas).toEqual([
          'put fecha_suscripcion',
          `post ${CONTRAPARTES}`,
        ]);
        expect(resultado.numero_contrato).toBe('7');
      });

      it.each([
        [
          'el ordenador toma el contrato (C9)',
          CONTRAPARTES,
          EN_FIRMA_ORDENADOR,
          'ORDENADOR_DEL_GASTO',
        ],
        [
          'el contratista firma (C13)',
          EN_FIRMA_CONTRATISTA,
          FIRMADO_CONTRATISTA,
          'PROVEEDOR',
        ],
      ])(
        'dentro de SUSCRITO no cambia la fecha: %s',
        async (_caso, actual, destino, rol) => {
          crud(RECTORIA, actual, SUSCRITO, {
            numero_contrato: '7',
            fecha_suscripcion: '2026-12-20T00:00:00Z',
          });

          await service.registrarEstado(42, {
            estado_parametro_id: SUSCRITO,
            estado_interno_parametro_id: destino,
            usuario_id: 7,
            usuario_rol: rol,
          });

          expect(crudPutMock).not.toHaveBeenCalled();
        },
      );

      it('un rechazo no toca la fecha', async () => {
        crud(RECTORIA, EN_REVISION_JEFE, POR_SUSCRIBIR, {
          numero_contrato: '7',
          fecha_suscripcion: '2026-12-20T00:00:00Z',
        });

        await service.registrarEstado(42, {
          estado_parametro_id: POR_SUSCRIBIR,
          estado_interno_parametro_id: RECHAZADO,
          usuario_id: 5,
          usuario_rol: 'JEFE_CONTRATACION_RECTOR',
        });

        expect(crudPutMock).not.toHaveBeenCalled();
      });

      it('si falla el PUT no registra el estado; el reintento guarda número y fecha juntos', async () => {
        crud(RECTORIA, APROBADO_JEFE, POR_SUSCRIBIR);
        crudPutMock.mockRejectedValueOnce(errorCrud(500));

        const error = await service
          .registrarEstado(42, aprobarJefe)
          .catch((e) => e);
        expect(error.getStatus()).toBe(500);
        expect(crudPostMock).not.toHaveBeenCalled();

        await service.registrarEstado(42, aprobarJefe);
        expect(crudPutMock).toHaveBeenLastCalledWith('contratos-generales/42', {
          numero_contrato: '3',
          fecha_suscripcion: DIA,
        });
        expect(crudPostMock).toHaveBeenCalledTimes(1);
      });

      it('si falla el estado después del PUT, el reintento conserva el número y vuelve a escribir la fecha', async () => {
        crud(RECTORIA, APROBADO_JEFE, POR_SUSCRIBIR);
        crudPostMock.mockRejectedValueOnce(errorCrud(500));

        const error = await service
          .registrarEstado(42, aprobarJefe)
          .catch((e) => e);
        expect(error.getStatus()).toBe(500);

        crud(RECTORIA, APROBADO_JEFE, POR_SUSCRIBIR, {
          numero_contrato: '3',
          fecha_suscripcion: DIA,
        });
        await service.registrarEstado(42, aprobarJefe);
        expect(crudPutMock).toHaveBeenLastCalledWith('contratos-generales/42', {
          fecha_suscripcion: DIA,
        });
        expect(llamadas).toEqual([
          'put fecha_suscripcion',
          `post ${CONTRAPARTES}`,
        ]);
      });

      it('IDEXUD (E7): la firma del contratista, que pasa el contrato a SUSCRITO, guarda número y fecha', async () => {
        crud(IDEXUD, EN_FIRMA_CONTRATISTA, POR_SUSCRIBIR);

        await service.registrarEstado(42, cambio);

        expect(crudPutMock).toHaveBeenCalledWith('contratos-generales/42', {
          numero_contrato: 'ID-3',
          fecha_suscripcion: DIA,
        });
      });

      it('IDEXUD (E16): la firma del jefe no cambia la fecha', async () => {
        crud(IDEXUD, EN_REVISION_JEFE_IDEXUD, SUSCRITO, {
          numero_contrato: 'ID-3',
          fecha_suscripcion: '2026-12-20T00:00:00Z',
        });

        await service.registrarEstado(42, {
          estado_parametro_id: SUSCRITO,
          estado_interno_parametro_id: FIRMADO_JEFE,
          usuario_id: 5,
          usuario_rol: 'JEFE_CONTRATACION_IDEXUD',
        });

        expect(crudPutMock).not.toHaveBeenCalled();
      });
    });

    describe('validación con la máquina de estados (#428)', () => {
      const rechazo = async (status: number, mensaje: string, datos = cambio) => {
        const error = await service.registrarEstado(42, datos).catch((e) => e);
        expect(error).toBeInstanceOf(HttpException);
        expect(error.getStatus()).toBe(status);
        expect(error.getResponse()).toEqual(
          expect.objectContaining({ Success: false, Status: status, Message: expect.stringContaining(mensaje) }),
        );
        // Nada se escribe: ni número ni estado.
        expect(conteoPostMock).not.toHaveBeenCalled();
        expect(crudPutMock).not.toHaveBeenCalled();
        expect(crudPostMock).not.toHaveBeenCalled();
      };

      it('consulta el estado actual activo del contrato en el CRUD', async () => {
        responder();
        await service.registrarEstado(42, cambio);
        expect(crudGetMock).toHaveBeenCalledWith('estados-contrato/', {
          params: {
            query: 'contrato_general_id.id:42,actual:true,activo:true',
            sortby: 'fecha_creacion,id',
            order: 'desc',
            limit: 1,
          },
        });
      });

      it('409 si el estado actual no permite ese destino (el contrato cambió antes)', async () => {
        responder({}, EN_REVISION_JEFE);
        await rechazo(409, 'estado actual del contrato no permite');
      });

      it('403 si el rol no está autorizado para la transición', async () => {
        responder({}, EN_FIRMA_CONTRATISTA);
        await rechazo(403, 'JEFE_CONTRATACION_RECTOR', {
          ...cambio,
          usuario_rol: 'JEFE_CONTRATACION_RECTOR',
        });
      });

      it('422 si la unidad ejecutora no tiene flujo de aprobación', async () => {
        responder({ unidad_ejecutora_id: 6820 });
        await rechazo(422, 'no tiene un flujo de aprobación');
      });

      it('sin estados previos solo acepta el registro en BORRADOR del abogado(a) de la unidad', async () => {
        const registro = {
          estado_parametro_id: POR_SUSCRIBIR,
          estado_interno_parametro_id: BORRADOR,
          usuario_id: 7,
          usuario_rol: 'ABOGADO_CONTRATACION_IDEXUD',
        };
        responder({}, null);
        await service.registrarEstado(42, registro);
        expect(crudPostMock).toHaveBeenCalledTimes(1);

        crudPostMock.mockClear();
        await rechazo(403, 'ABOGADO_CONTRATACION_RECTOR', {
          ...registro,
          usuario_rol: 'ABOGADO_CONTRATACION_RECTOR',
        });
      });

      it('una respuesta vacía del CRUD ([{}]) se trata como contrato sin estado', async () => {
        crudGetMock.mockImplementation(async (url: string) =>
          url === 'estados-contrato/' ? { data: { Data: [{}] } } : contrato(),
        );
        await rechazo(409, 'estado actual');
      });

      it('Rectoría tras una firma: lee el historial y solo la parte que no ha firmado lo toma (C15, C16)', async () => {
        // Estados internos del contrato, del más antiguo al actual.
        const historial = (...ids: number[]) =>
          crudGetMock.mockImplementation(async (url: string, opciones: any) =>
            url !== 'estados-contrato/'
              ? contrato({ unidad_ejecutora_id: 6818, numero_contrato: 'R-1' })
              : opciones.params.query.includes('actual:true')
                ? { data: { Data: [{ estado_interno_parametro_id: ids[ids.length - 1], actual: true }] } }
                : { data: { Data: ids.map((id) => ({ estado_interno_parametro_id: id })) } },
          );
        const ordenadorToma = {
          estado_parametro_id: SUSCRITO,
          estado_interno_parametro_id: 6801,
          usuario_id: 7,
          usuario_rol: 'ORDENADOR_DEL_GASTO',
        };

        // El abogado(a) ya no registra MINUTA_APROBADA tras la firma del contratista.
        historial(6802, 6804);
        await rechazo(409, 'estado actual', {
          ...ordenadorToma,
          estado_interno_parametro_id: 6817,
          usuario_rol: 'ABOGADO_CONTRATACION_RECTOR',
        });

        // Firmó el contratista y el ordenador no: el ordenador lo toma (C16).
        await service.registrarEstado(42, ordenadorToma);
        expect(crudGetMock).toHaveBeenCalledWith('estados-contrato/', {
          params: {
            query: 'contrato_general_id.id:42,activo:true',
            sortby: 'fecha_creacion,id',
            order: 'asc',
            limit: 0,
          },
        });
        expect(crudPostMock).toHaveBeenCalledTimes(1);

        // El ordenador ya firmó en la ronda: no puede tomarlo de nuevo. Con las dos firmas y
        // sin cierre (falló C17), el MID completa el cierre y responde 409.
        crudPostMock.mockClear();
        historial(6801, 6808, 6802, 6804);
        const error = await service.registrarEstado(42, ordenadorToma).catch((e) => e);
        expect(error.getStatus()).toBe(409);
        expect(error.getResponse().Message).toContain('se completó su aprobación');
        expect(crudPostMock).toHaveBeenCalledTimes(1);
        expect(crudPostMock.mock.calls[0][1].estado_interno_parametro_id).toBe(99996);
      });
    });

    describe('pasos automáticos de IDEXUD tras las firmas (E9, E18)', () => {
      const IDEXUD = 6819;
      const EN_VALIDACION = 99006;
      const FIRMADO_JEFE = 99005;
      const MINUTA_APROBADA = 99996;
      const firmaContratista = {
        estado_parametro_id: SUSCRITO,
        estado_interno_parametro_id: FIRMADO_CONTRATISTA,
        usuario_id: 7,
        usuario_rol: 'PROVEEDOR',
      };
      const firmaJefe = {
        ...firmaContratista,
        estado_interno_parametro_id: FIRMADO_JEFE,
        usuario_rol: 'JEFE_CONTRATACION_IDEXUD',
      };
      // Estados internos del contrato en el CRUD, del más antiguo al actual: cada POST agrega
      // el suyo. `fallas` hace fallar los primeros intentos de escribir el paso automático.
      let estados: number[];
      const crud = (ids: number[], rol = 'PROVEEDOR', fallas = 0) => {
        estados = [...ids];
        crudGetMock.mockImplementation(async (url: string, opciones: any) =>
          url !== 'estados-contrato/'
            ? contrato({ unidad_ejecutora_id: IDEXUD, numero_contrato: 'ID-1' })
            : opciones.params.query.includes('actual:true')
              ? {
                  data: {
                    Data: [
                      {
                        id: estados.length,
                        estado_interno_parametro_id: estados[estados.length - 1],
                        actual: true,
                        usuario_id: 7,
                        usuario_rol: rol,
                      },
                    ],
                  },
                }
              : { data: { Data: estados.map((id) => ({ estado_interno_parametro_id: id })) } },
        );
        crudPostMock.mockImplementation(async (_url: string, cuerpo: any) => {
          const automatico = [EN_VALIDACION, MINUTA_APROBADA].includes(
            cuerpo.estado_interno_parametro_id,
          );
          if (automatico && fallas > 0) {
            fallas--;
            throw errorCrud(500);
          }
          estados.push(cuerpo.estado_interno_parametro_id);
          return { data: { Data: { id: estados.length } } };
        });
      };
      const escritos = () =>
        crudPostMock.mock.calls.map(([, cuerpo]) => cuerpo.estado_interno_parametro_id);
      // Simula otra solicitud que, justo después de la firma, deja el contrato en `luego`.
      const otraSolicitudTrasLaFirma = (firma: number, ...luego: number[]) => {
        const post = crudPostMock.getMockImplementation()!;
        crudPostMock.mockImplementation(async (url: string, cuerpo: any) => {
          const respuesta = await post(url, cuerpo);
          if (cuerpo.estado_interno_parametro_id === firma) estados.push(...luego);
          return respuesta;
        });
      };
      const leyoHistorial = () =>
        crudGetMock.mock.calls.some(
          ([url, opciones]) => url === 'estados-contrato/' && opciones?.params?.order === 'asc',
        );

      it('E7+E9: la firma del contratista registra también la validación del supervisor, sin leer el historial', async () => {
        crud([EN_FIRMA_CONTRATISTA]);

        const resultado = await service.registrarEstado(42, firmaContratista);

        expect(escritos()).toEqual([FIRMADO_CONTRATISTA, EN_VALIDACION]);
        expect(crudPostMock).toHaveBeenLastCalledWith(
          'estados-contrato/',
          expect.objectContaining({ estado_parametro_id: SUSCRITO, usuario_rol: 'PROVEEDOR' }),
        );
        expect(resultado.cierre).toEqual({
          estado_interno_parametro_id: EN_VALIDACION,
          estado_parametro_id: SUSCRITO,
        });
        expect(leyoHistorial()).toBe(false);
      });

      it('E16+E18: la firma del jefe registra también MINUTA_APROBADA, a nombre del jefe', async () => {
        crud([EN_REVISION_JEFE], 'JEFE_CONTRATACION_IDEXUD');

        const resultado = await service.registrarEstado(42, firmaJefe);

        expect(escritos()).toEqual([FIRMADO_JEFE, MINUTA_APROBADA]);
        expect(crudPostMock).toHaveBeenLastCalledWith(
          'estados-contrato/',
          expect.objectContaining({ usuario_rol: 'JEFE_CONTRATACION_IDEXUD' }),
        );
        expect(resultado.cierre).toEqual({
          estado_interno_parametro_id: MINUTA_APROBADA,
          estado_parametro_id: SUSCRITO,
        });
      });

      it('no repite E9 si otra solicitud ya lo registró, ni lo escribe si el supervisor ya actuó', async () => {
        crud([EN_FIRMA_CONTRATISTA]);
        otraSolicitudTrasLaFirma(FIRMADO_CONTRATISTA, EN_VALIDACION);
        await service.registrarEstado(42, firmaContratista);
        expect(escritos()).toEqual([FIRMADO_CONTRATISTA]);
        expect(estados.filter((id) => id === EN_VALIDACION)).toHaveLength(1);

        jest.clearAllMocks();
        crud([EN_FIRMA_CONTRATISTA]);
        otraSolicitudTrasLaFirma(FIRMADO_CONTRATISTA, EN_VALIDACION, 99007);
        await service.registrarEstado(42, firmaContratista);
        expect(escritos()).toEqual([FIRMADO_CONTRATISTA]);
        expect(estados[estados.length - 1]).toBe(99007);
      });

      it('si E9 falla dos veces propaga el error del CRUD; la firma ya quedó registrada', async () => {
        crud([EN_FIRMA_CONTRATISTA], 'PROVEEDOR', 2);

        const error = await service.registrarEstado(42, firmaContratista).catch((e) => e);

        expect(error.getStatus()).toBe(500);
        expect(escritos()).toEqual([FIRMADO_CONTRATISTA, EN_VALIDACION, EN_VALIDACION]);
        expect(estados[estados.length - 1]).toBe(FIRMADO_CONTRATISTA);
      });

      describe('firma registrada sin su paso automático (falló E9 o E18)', () => {
        it('al repetir la firma del contratista, registra solo E9 y responde como una firma exitosa', async () => {
          crud([EN_FIRMA_CONTRATISTA, FIRMADO_CONTRATISTA]);

          const resultado = await service.registrarEstado(42, firmaContratista);

          expect(escritos()).toEqual([EN_VALIDACION]);
          expect(resultado).toEqual({
            estado: expect.objectContaining({ estado_interno_parametro_id: EN_VALIDACION }),
            numero_contrato: 'ID-1',
            cierre: { estado_interno_parametro_id: EN_VALIDACION, estado_parametro_id: SUSCRITO },
          });
        });

        it('al repetir la firma del jefe, registra solo E18', async () => {
          crud([EN_REVISION_JEFE, FIRMADO_JEFE], 'JEFE_CONTRATACION_IDEXUD');

          const resultado = await service.registrarEstado(42, firmaJefe);

          expect(escritos()).toEqual([MINUTA_APROBADA]);
          expect(resultado.cierre).toEqual({
            estado_interno_parametro_id: MINUTA_APROBADA,
            estado_parametro_id: SUSCRITO,
          });
        });

        it('con otra solicitud (incluido un cliente que envía E9), registra E9 a nombre de quien firmó y responde 409', async () => {
          crud([EN_FIRMA_CONTRATISTA, FIRMADO_CONTRATISTA]);

          const error = await service
            .registrarEstado(42, {
              ...firmaContratista,
              estado_interno_parametro_id: EN_VALIDACION,
              usuario_id: 9,
              usuario_rol: 'SUPERVISOR',
            })
            .catch((e) => e);

          expect(error.getStatus()).toBe(409);
          expect(error.getResponse().Message).toContain('validación de firma del supervisor');
          expect(escritos()).toEqual([EN_VALIDACION]);
          expect(crudPostMock).toHaveBeenLastCalledWith(
            'estados-contrato/',
            expect.objectContaining({ usuario_id: 7, usuario_rol: 'PROVEEDOR' }),
          );
        });
      });
    });

    describe('cierre automático de Rectoría tras la segunda firma (C17)', () => {
      const RECTORIA = 6818;
      const CONTRAPARTES = 99997;
      const MINUTA_APROBADA = 99996;
      const EN_FIRMA_ORDENADOR = 6801;
      const FIRMADO_ORDENADOR = 6808;
      const EN_FIRMA_CONTRATISTA = 6802;
      const FIRMADO_CONTRATISTA = 6804;
      const firmaDelContratista = {
        estado_parametro_id: SUSCRITO,
        estado_interno_parametro_id: FIRMADO_CONTRATISTA,
        usuario_id: 7,
        usuario_rol: 'PROVEEDOR',
      };
      // Estados internos del contrato en el CRUD, del más antiguo al actual: cada POST
      // agrega el suyo. `fallas` hace fallar los primeros intentos de escribir el cierre con
      // el error `status` del CRUD; con `seGuarda`, el intento fallido sí queda registrado
      // (se pierde la respuesta).
      let estados: number[];
      const crud = (ids: number[], fallas = 0, seGuarda = false, status = 500) => {
        estados = [...ids];
        crudGetMock.mockImplementation(async (url: string, opciones: any) =>
          url !== 'estados-contrato/'
            ? contrato({ unidad_ejecutora_id: RECTORIA, numero_contrato: 'R-1' })
            : opciones.params.query.includes('actual:true')
              ? {
                  data: {
                    Data: [
                      {
                        id: estados.length,
                        estado_interno_parametro_id: estados[estados.length - 1],
                        actual: true,
                        usuario_id: 7,
                        usuario_rol: 'PROVEEDOR',
                      },
                    ],
                  },
                }
              : { data: { Data: estados.map((id) => ({ estado_interno_parametro_id: id })) } },
        );
        crudPostMock.mockImplementation(async (_url: string, cuerpo: any) => {
          const esCierre = cuerpo.estado_interno_parametro_id === MINUTA_APROBADA;
          if (esCierre && fallas > 0) {
            fallas--;
            if (seGuarda) estados.push(cuerpo.estado_interno_parametro_id);
            throw errorCrud(status);
          }
          estados.push(cuerpo.estado_interno_parametro_id);
          return { data: { Data: { id: estados.length } } };
        });
      };
      const escritos = () =>
        crudPostMock.mock.calls.map(([, cuerpo]) => cuerpo.estado_interno_parametro_id);
      const ordenadorYaFirmo = [CONTRAPARTES, EN_FIRMA_ORDENADOR, FIRMADO_ORDENADOR, EN_FIRMA_CONTRATISTA];
      // Simula otra solicitud que, justo después de la firma, deja el contrato en `luego`.
      const otraSolicitudTrasLaFirma = (firma: number, ...luego: number[]) => {
        const post = crudPostMock.getMockImplementation()!;
        crudPostMock.mockImplementation(async (url: string, cuerpo: any) => {
          const respuesta = await post(url, cuerpo);
          if (cuerpo.estado_interno_parametro_id === firma) estados.push(...luego);
          return respuesta;
        });
      };

      it('no repite el cierre si otra solicitud ya lo registró', async () => {
        crud(ordenadorYaFirmo);
        otraSolicitudTrasLaFirma(FIRMADO_CONTRATISTA, MINUTA_APROBADA);

        await service.registrarEstado(42, firmaDelContratista);

        expect(escritos()).toEqual([FIRMADO_CONTRATISTA]);
        expect(estados.filter((id) => id === MINUTA_APROBADA)).toHaveLength(1);
      });

      it('la segunda firma registra también MINUTA_APROBADA, a nombre de quien firmó', async () => {
        crud(ordenadorYaFirmo);

        const resultado = await service.registrarEstado(42, firmaDelContratista);

        expect(escritos()).toEqual([FIRMADO_CONTRATISTA, MINUTA_APROBADA]);
        expect(crudPostMock).toHaveBeenLastCalledWith('estados-contrato/', {
          estado_parametro_id: SUSCRITO,
          estado_interno_parametro_id: MINUTA_APROBADA,
          usuario_id: 7,
          usuario_rol: 'PROVEEDOR',
          contrato_general_id: { id: 42 },
        });
        expect(resultado).toEqual({
          estado: { id: 5 },
          numero_contrato: 'R-1',
          cierre: { estado_interno_parametro_id: MINUTA_APROBADA, estado_parametro_id: SUSCRITO },
        });
      });

      it('la primera firma no cierra: lee el historial y responde sin cierre', async () => {
        crud([CONTRAPARTES, EN_FIRMA_CONTRATISTA]);

        const resultado = await service.registrarEstado(42, firmaDelContratista);

        expect(escritos()).toEqual([FIRMADO_CONTRATISTA]);
        expect(resultado).not.toHaveProperty('cierre');
      });

      it('fuera de las firmas de Rectoría no lee el historial', async () => {
        crud([CONTRAPARTES]);

        await service.registrarEstado(42, {
          ...firmaDelContratista,
          estado_interno_parametro_id: EN_FIRMA_CONTRATISTA,
        });

        expect(escritos()).toEqual([EN_FIRMA_CONTRATISTA]);
        expect(crudGetMock).not.toHaveBeenCalledWith(
          'estados-contrato/',
          expect.objectContaining({ params: expect.objectContaining({ order: 'asc' }) }),
        );
      });

      it('si el cierre falla una vez, lo reintenta', async () => {
        crud(ordenadorYaFirmo, 1);

        const resultado = await service.registrarEstado(42, firmaDelContratista);

        expect(escritos()).toEqual([FIRMADO_CONTRATISTA, MINUTA_APROBADA, MINUTA_APROBADA]);
        expect(estados.slice(-2)).toEqual([FIRMADO_CONTRATISTA, MINUTA_APROBADA]);
        expect(resultado).toHaveProperty('cierre');
      });

      it('si el primer intento sí quedó registrado (se perdió la respuesta), no lo registra dos veces', async () => {
        crud(ordenadorYaFirmo, 1, true);

        const resultado = await service.registrarEstado(42, firmaDelContratista);

        expect(escritos()).toEqual([FIRMADO_CONTRATISTA, MINUTA_APROBADA]);
        expect(estados.filter((id) => id === MINUTA_APROBADA)).toHaveLength(1);
        expect(resultado).toHaveProperty('cierre');
      });

      it('si el cierre falla dos veces propaga el error del CRUD sin cambiarlo; la firma ya quedó registrada', async () => {
        crud(ordenadorYaFirmo, 2);

        const error = await service.registrarEstado(42, firmaDelContratista).catch((e) => e);

        // Status y cuerpo del customerror del CRUD, como en el resto de escrituras.
        expect(error).toBeInstanceOf(HttpException);
        expect(error.getStatus()).toBe(500);
        expect(error.getResponse()).toEqual({ Status: '500', Message: 'error' });
        expect(escritos()).toEqual([FIRMADO_CONTRATISTA, MINUTA_APROBADA, MINUTA_APROBADA]);
        expect(estados[estados.length - 1]).toBe(FIRMADO_CONTRATISTA);
      });

      it('un rechazo 4xx del CRUD al cierre no se reintenta y se propaga sin cambiarlo', async () => {
        crud(ordenadorYaFirmo, 1, false, 400);

        const error = await service.registrarEstado(42, firmaDelContratista).catch((e) => e);

        expect(error.getStatus()).toBe(400);
        expect(error.getResponse()).toEqual({ Status: '400', Message: 'error' });
        expect(escritos()).toEqual([FIRMADO_CONTRATISTA, MINUTA_APROBADA]);
      });

      it('ningún cliente registra MINUTA_APROBADA: lo registra el MID, a nombre de quien firmó', async () => {
        crud([...ordenadorYaFirmo, FIRMADO_CONTRATISTA]);

        const error = await service
          .registrarEstado(42, {
            ...firmaDelContratista,
            estado_interno_parametro_id: MINUTA_APROBADA,
            usuario_id: 9,
            usuario_rol: 'ORDENADOR_DEL_GASTO',
          })
          .catch((e) => e);

        expect(error.getStatus()).toBe(409);
        expect(escritos()).toEqual([MINUTA_APROBADA]);
        expect(crudPostMock).toHaveBeenLastCalledWith(
          'estados-contrato/',
          expect.objectContaining({ usuario_id: 7, usuario_rol: 'PROVEEDOR' }),
        );
      });

      describe('segunda firma registrada sin el cierre (falló C17)', () => {
        const conDosFirmas = [...ordenadorYaFirmo, FIRMADO_CONTRATISTA];

        it('al repetir la firma, registra solo el cierre y responde como una firma exitosa', async () => {
          crud(conDosFirmas);

          const resultado = await service.registrarEstado(42, firmaDelContratista);

          expect(escritos()).toEqual([MINUTA_APROBADA]);
          expect(estados.slice(-2)).toEqual([FIRMADO_CONTRATISTA, MINUTA_APROBADA]);
          expect(resultado).toEqual({
            estado: expect.objectContaining({ id: estados.length, estado_interno_parametro_id: MINUTA_APROBADA }),
            numero_contrato: 'R-1',
            cierre: { estado_interno_parametro_id: MINUTA_APROBADA, estado_parametro_id: SUSCRITO },
          });
        });

        it('con otra solicitud, registra el cierre y responde 409 con el motivo', async () => {
          crud(conDosFirmas);

          const error = await service
            .registrarEstado(42, {
              estado_parametro_id: SUSCRITO,
              estado_interno_parametro_id: EN_FIRMA_ORDENADOR,
              usuario_id: 9,
              usuario_rol: 'ORDENADOR_DEL_GASTO',
            })
            .catch((e) => e);

          expect(error.getStatus()).toBe(409);
          expect(error.getResponse().Message).toContain('Minuta aprobada');
          expect(escritos()).toEqual([MINUTA_APROBADA]);
        });

        it('si el cierre vuelve a fallar, propaga el error del CRUD y no registra otra firma', async () => {
          crud(conDosFirmas, 2);

          const error = await service.registrarEstado(42, firmaDelContratista).catch((e) => e);

          expect(error.getStatus()).toBe(500);
          expect(error.getResponse()).toEqual({ Status: '500', Message: 'error' });
          expect(escritos()).toEqual([MINUTA_APROBADA, MINUTA_APROBADA]);
          expect(estados[estados.length - 1]).toBe(FIRMADO_CONTRATISTA);
        });

        it('con una sola firma en la ronda no hace nada distinto (la firma sigue su curso)', async () => {
          crud([CONTRAPARTES, EN_FIRMA_CONTRATISTA]);

          await service.registrarEstado(42, firmaDelContratista);

          expect(escritos()).toEqual([FIRMADO_CONTRATISTA]);
        });
      });
    });
  });

  describe('consulta del listado (getAll y getAllWithIds)', () => {
    // Las vigencias (tipo 121) salen del caché de parámetros: ver
    // crearParametrosIndexados.
    const responder = (contratos: any[]) =>
      crudGetMock.mockResolvedValue({
        data: { Data: contratos, Metadata: { total: contratos.length } },
      });

    const paramsCrud = () =>
      crudGetMock.mock.calls.find(([url]) => url === 'contratos-generales')?.[1]
        ?.params;

    const condiciones = (query: string) => query.split(',').sort();

    it('traduce el queryFilter del MF al query del CRUD en Beego', async () => {
      responder([]);
      // Como lo arma getContratos del MF con los filtros de consulta-contrato.
      const queryFilter = [
        '"unidad_ejecutora_id":146',
        '"vigencia":"2026"',
        '"tipoContratoId":"6540"',
        '"contratista.tipo_persona_id":"10"',
        '"contratista.numero_documento":"123"',
        '"numeroElaboracion":"CE-1"',
        '"id":"104"',
        '"estados.estado_parametro_id":6774',
        '"fechaCreacion":{"start":"2026-01-01","end":"2026-03-31"}',
      ].join(',');

      await service.getAll({ queryFilter, limit: 20, offset: 40 });

      const params = paramsCrud();
      expect(condiciones(params.query)).toEqual(
        condiciones(
          [
            'activo:true',
            'unidad_ejecutora_id:146',
            'tipo_contrato_id:6540',
            'tipo_persona_id:10',
            'proveedor_numero_documento:123',
            'consecutivo_elaboracion:CE-1',
            'id:104',
            'vigencia_id:9001',
            'fecha_creacion__gte:2026-01-01',
            'fecha_creacion__lt:2026-04-01',
          ].join(','),
        ),
      );
      expect(params).toMatchObject({ include: 'estados', limit: 20, offset: 40 });
      expect(getParametrosIndexados).toHaveBeenCalledWith(['121']);
      expect(crudGetMock).not.toHaveBeenCalledWith('parametro', expect.anything());
    });

    it('sin queryFilter consulta los contratos activos con su estado actual y solo los campos del listado', async () => {
      responder([]);

      await service.getAllWithIds({});

      expect(paramsCrud()).toEqual({
        query: 'activo:true',
        // Nombres de Go: el CRUD en Beego busca cada campo así.
        fields:
          'Id,NumeroContrato,ConsecutivoElaboracion,VigenciaId,UnidadEjecutoraId,TipoContratoId,TipoMonedaId,ValorPesos,ValorContratoMe,ProveedorNumeroDocumento,TipoPersonaId,ClaseProveedorId,FechaCreacion,FechaModificacion',
        include: 'estados',
        limit: 10,
        offset: 0,
      });
    });

    it('una vigencia sin parámetro se envía como vigencia_id:0 y el CRUD responde vacío', async () => {
      responder([]);

      const result = await service.getAll({ queryFilter: '"vigencia":"2030"' });

      expect(condiciones(paramsCrud().query)).toEqual(
        condiciones('activo:true,vigencia_id:0'),
      );
      expect(result.Data).toEqual([]);
    });

    it('filtra por estado en el MID, sobre el estado actual de cada contrato', async () => {
      responder([
        {
          Id: 1,
          estados: [{ id: 1, estado_parametro_id: 6774, actual: true }],
        },
        {
          // Tuvo el estado 6774, pero su estado actual es otro.
          Id: 2,
          estados: [
            { id: 2, estado_parametro_id: 6774, actual: false },
            { id: 3, estado_parametro_id: 6773, actual: true },
          ],
        },
      ]);

      const result = await service.getAll({
        queryFilter: '"estados.estado_parametro_id":6774',
      });

      expect(paramsCrud().query).toBe('activo:true');
      expect(result.Data.map((contrato) => contrato.id)).toEqual([1]);
    });

    it('getAll responde la forma liviana: vigencia, tipo de contrato, unidad ejecutora, contratista y estado actual', async () => {
      // Con fields el CRUD responde las llaves con el nombre del campo en Go.
      responder([
        {
          Id: 104,
          VigenciaId: 9001,
          TipoContratoId: 6540,
          ProveedorNumeroDocumento: '123',
          TipoPersonaId: 10,
          ClaseProveedorId: 5,
          UnidadEjecutoraId: 6818,
          FechaCreacion: '2026-01-10T08:00:00Z',
          FechaModificacion: '2026-01-11T08:00:00Z',
          estados: [
            {
              id: 1,
              contrato_general_id: { id: 104, vigencia_id: 0 },
              estado_parametro_id: 1,
              actual: false,
            },
            {
              id: 2,
              contrato_general_id: { id: 104, vigencia_id: 0 },
              estado_parametro_id: 1,
              estado_interno_parametro_id: 55,
              actual: true,
            },
          ],
        },
      ]);
      // Aunque la unidad tenga nombre en Parámetros, el listado la deja como id.
      const parametros = crearParametrosIndexados();
      parametros.set(146, crearMapa([[6818, 'Unidad Ejecutora 01']]));
      getParametrosIndexados.mockResolvedValue(parametros);

      const result = await service.getAll({});

      expect(result.Data[0]).toEqual({
        id: 104,
        vigencia: '2026',
        tipo_contrato_id: 'Prestación de servicios',
        unidad_ejecutora_id: 6818,
        fecha_creacion: '2026-01-10T08:00:00Z',
        fecha_modificacion: '2026-01-11T08:00:00Z',
        estados: {
          id: 2,
          contrato_general_id: 104,
          estado_parametro_id: 'Por suscribir',
          estado_interno_parametro_id: 55,
          actual: true,
        },
        contratista: {
          numero_documento: '123',
          tipo_persona_id: 'Natural',
          clase_contratista_id: 5,
          nombre: 'Proveedor',
        },
      });
    });

    it('getAll con ids deja cada id como id y agrega su nombre aparte, para que el MF decida con el id', async () => {
      responder([
        {
          Id: 104,
          VigenciaId: 9001,
          TipoContratoId: 6540,
          ProveedorNumeroDocumento: '123',
          TipoPersonaId: 10,
          UnidadEjecutoraId: 6818,
          estados: [
            {
              id: 2,
              contrato_general_id: { id: 104 },
              estado_parametro_id: 1,
              estado_interno_parametro_id: 55,
              actual: true,
            },
          ],
        },
      ]);

      const result = await service.getAll({}, true);

      expect(result.Data[0]).toEqual(
        expect.objectContaining({
          id: 104,
          tipo_contrato_id: 6540,
          tipo_contrato: 'Prestación de servicios',
          unidad_ejecutora_id: 6818,
          estados: expect.objectContaining({
            estado_parametro_id: 1,
            estado_parametro: 'Por suscribir',
            estado_interno_parametro_id: 55,
          }),
        }),
      );
      expect(result.Data[0].contratista).toEqual(
        expect.objectContaining({ tipo_persona_id: 10, tipo_persona: 'Natural' }),
      );
    });

    it('getAllWithIds separa id y nombre, y usa el id cuando el parámetro no existe', async () => {
      responder([
        {
          Id: 1,
          VigenciaId: 9001,
          TipoContratoId: 6540,
          TipoPersonaId: 10,
          ClaseProveedorId: 42,
          ProveedorNumeroDocumento: '123',
          estados: [
            {
              id: 3,
              contrato_general_id: { id: 1 },
              estado_parametro_id: 999,
              actual: true,
            },
          ],
        },
      ]);

      const result = await service.getAllWithIds({});

      expect(result.Data[0]).toEqual({
        id: 1,
        vigencia: '2026',
        tipo_contrato_id: 6540,
        tipo_contrato: 'Prestación de servicios',
        estados: {
          id: 3,
          contrato_general_id: 1,
          estado_parametro_id: 999,
          estado_parametro: 999,
          actual: true,
        },
        contratista: {
          numero_documento: '123',
          tipo_persona_id: 10,
          tipo_persona: 'Natural',
          clase_contratista_id: 42,
          clase_contratista: 42,
          nombre: 'Proveedor',
        },
      });
    });
    it('getAll incluye número/consecutivo, unidad ejecutora, valor, moneda y la aprobación más reciente en YYYY-MM-DD (#426)', async () => {
      responder([
        {
          Id: 205,
          NumeroContrato: 'REC-001',
          ConsecutivoElaboracion: '15',
          VigenciaId: 9001,
          UnidadEjecutoraId: 6818,
          TipoContratoId: 6540,
          TipoMonedaId: 6635,
          ValorPesos: null,
          ValorContratoMe: 12500,
          ProveedorNumeroDocumento: '123',
          TipoPersonaId: 10,
          ClaseProveedorId: 5,
          FechaCreacion: '2026-02-01T10:00:00Z',
          FechaModificacion: '2026-02-02T10:00:00Z',
          estados: [
            {
              id: 10,
              contrato_general_id: { id: 205 },
              estado_parametro_id: 1,
              estado_interno_parametro_id: 6809,
              fecha_evento: '2026-02-05T00:00:00Z',
              fecha_creacion: '2026-02-05T01:36:00Z',
              actual: false,
            },
            {
              id: 11,
              contrato_general_id: { id: 205 },
              estado_parametro_id: 1,
              estado_interno_parametro_id: 6809,
              fecha_evento: '2026-02-10T00:00:00Z',
              fecha_creacion: '2026-02-10T17:20:00Z',
              actual: false,
            },
            {
              id: 12,
              contrato_general_id: { id: 205 },
              estado_parametro_id: 1,
              estado_interno_parametro_id: 6801,
              actual: true,
            },
          ],
        },
      ]);

      const result = await service.getAll({});

      expect(result.Data[0]).toMatchObject({
        id: 205,
        numero_contrato: 'REC-001',
        consecutivo_elaboracion: '15',
        vigencia: '2026',
        unidad_ejecutora_id: 6818,
        tipo_contrato_id: 'Prestación de servicios',
        tipo_moneda_id: 'Dólar Estadounidense',
        tipo_moneda_codigo: 'USD',
        valor_contrato_me: 12500,
        fecha_creacion: '2026-02-01T10:00:00Z',
        fecha_aprobado: '2026-02-10',
      });
    });

    it('getAll toma fecha_aprobado de la firma del jefe (FIRMADO_JEFE) en IDEXUD', async () => {
      responder([
        {
          Id: 206,
          VigenciaId: 9001,
          TipoContratoId: 6540,
          ProveedorNumeroDocumento: '123',
          TipoPersonaId: 10,
          ClaseProveedorId: 5,
          estados: [
            {
              id: 20,
              contrato_general_id: { id: 206 },
              estado_parametro_id: 1,
              estado_interno_parametro_id: 99005, // FIRMADO_JEFE (mock)
              fecha_evento: '2026-03-04T00:00:00Z',
              fecha_creacion: '2026-03-04T15:00:00Z',
              actual: false,
            },
            {
              id: 21,
              contrato_general_id: { id: 206 },
              estado_parametro_id: 1,
              estado_interno_parametro_id: 99996, // MINUTA_APROBADA (mock)
              fecha_evento: '2026-03-04T00:00:00Z',
              fecha_creacion: '2026-03-04T15:00:01Z',
              actual: true,
            },
          ],
        },
      ]);

      const result = await service.getAll({});

      expect(result.Data[0].fecha_aprobado).toBe('2026-03-04');
    });

    it('usa tipo_persona de proveedores_mid cuando tipo_persona_id no está en Parámetros 132 (#426)', async () => {
      const contratosMock = [
        {
          Id: 301,
          VigenciaId: 9001,
          TipoContratoId: 6540,
          ProveedorNumeroDocumento: '1032365185',
          TipoPersonaId: 6711,
          estados: [{ id: 20, contrato_general_id: { id: 301 }, estado_parametro_id: 1, actual: true }],
        },
        {
          Id: 302,
          VigenciaId: 9001,
          TipoContratoId: 6540,
          ProveedorNumeroDocumento: '900123456',
          TipoPersonaId: 6712,
          estados: [{ id: 21, contrato_general_id: { id: 302 }, estado_parametro_id: 1, actual: true }],
        },
      ];
      mockedAxios.get = jest.fn((url: string, config?: any) => {
        if (url.includes('contratistas?id=1032365185')) {
          return Promise.resolve({
            status: 200,
            data: {
              Data: {
                proveedor: {
                  nombre_completo_proveedor: 'JUAN PABLO MORENO RICO',
                  tipo_persona: 'NATURAL',
                },
              },
            },
          });
        }
        if (url.includes('contratistas?id=900123456')) {
          return Promise.resolve({
            status: 200,
            data: {
              Data: {
                proveedor: {
                  nombre_completo_proveedor: 'EMPRESA DEMO SAS',
                  tipo_persona: { valor: 'JURIDICA' },
                },
              },
            },
          });
        }
        return Promise.resolve({
          status: 200,
          data:
            url.includes('parametro')
              ? vigenciasCrud.data
              : { Data: contratosMock, Metadata: { total: 2 } },
        });
      }) as any;

      const resAll = await service.getAll({});
      expect(resAll.Data[0].contratista.tipo_persona_id).toBe('Persona Natural');
      expect(resAll.Data[1].contratista.tipo_persona_id).toBe('Persona Jurídica');

      const resWithIds = await service.getAllWithIds({});
      expect(resWithIds.Data[0].contratista).toMatchObject({
        tipo_persona_id: 6711,
        tipo_persona: 'Persona Natural',
      });
      expect(resWithIds.Data[1].contratista).toMatchObject({
        tipo_persona_id: 6712,
        tipo_persona: 'Persona Jurídica',
      });
    });
  });
});
