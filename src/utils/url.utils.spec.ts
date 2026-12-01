import {
  construirUrl,
  ErrorConfiguracionUrl,
  normalizarBase,
  unirUrl,
  versionDistinta,
  versionesEnBase,
} from './url.utils';

describe('url.utils', () => {
  describe('normalizarBase con versión', () => {
    it.each([
      'http://crud.test',
      'http://crud.test/',
      'http://crud.test/v1',
      'http://crud.test/v1/',
      '  http://crud.test/v1/  ',
    ])('%p queda en http://crud.test/v1', (base) => {
      expect(normalizarBase(base, 'v1')).toBe('http://crud.test/v1');
    });

    it.each(['v1', '/v1', 'v1/', '/v1/', 'V1'])(
      'acepta la versión escrita como %p',
      (version) => {
        expect(normalizarBase('http://crud.test', version)).toBe(
          'http://crud.test/v1',
        );
      },
    );

    it('conserva el prefijo de ruta del host (API Gateway)', () => {
      expect(
        normalizarBase(
          'https://oas.test/apioas/gestion_contractual_crud',
          'v1',
        ),
      ).toBe('https://oas.test/apioas/gestion_contractual_crud/v1');
      expect(
        normalizarBase(
          'https://oas.test/apioas/gestion_contractual_crud/v1/',
          'v1',
        ),
      ).toBe('https://oas.test/apioas/gestion_contractual_crud/v1');
    });

    it('compara la versión como segmento completo, no como sufijo de texto', () => {
      expect(normalizarBase('http://crud.test/apiv1', 'v1')).toBe(
        'http://crud.test/apiv1/v1',
      );
    });

    it('si la base trae otra versión la deja tal cual', () => {
      expect(normalizarBase('http://crud.test/v2/', 'v1')).toBe(
        'http://crud.test/v2',
      );
    });

    it('rechaza una versión que no es vN', () => {
      expect(() => normalizarBase('http://crud.test', 'beta')).toThrow(
        ErrorConfiguracionUrl,
      );
    });
  });

  describe('normalizarBase sin versión', () => {
    it.each([
      ['http://mid.test', 'http://mid.test'],
      ['http://mid.test/', 'http://mid.test'],
      ['http://mid.test///', 'http://mid.test'],
      ['http://mid.test/v1/', 'http://mid.test/v1'],
    ])('%p -> %p (solo quita la barra final)', (base, esperado) => {
      expect(normalizarBase(base)).toBe(esperado);
    });
  });

  it.each([undefined, null, '', '   ', '/', 'crud.test', 'ftp://crud.test'])(
    'lanza ErrorConfiguracionUrl si la base es %p',
    (base) => {
      expect(() => normalizarBase(base as any, 'v1')).toThrow(
        ErrorConfiguracionUrl,
      );
    },
  );

  it('el error de configuración no expone la URL', () => {
    expect(() => normalizarBase('notaurl://secreto', 'v1')).toThrow(
      /^URL base inválida$/,
    );
  });

  describe('versionesEnBase y versionDistinta', () => {
    it('encuentra los segmentos de versión de la ruta', () => {
      expect(versionesEnBase('http://host/api/v1/')).toEqual(['v1']);
      expect(versionesEnBase('http://host/api')).toEqual([]);
    });

    it('avisa solo si la base trae una versión distinta de la requerida', () => {
      expect(versionDistinta('http://host/v2/', 'v1')).toBe('v2');
      expect(versionDistinta('http://host/v1/', 'v1')).toBeNull();
      expect(versionDistinta('http://host/', 'v1')).toBeNull();
      expect(versionDistinta('http://host/v2/')).toBeNull();
    });
  });

  describe('unirUrl', () => {
    it.each([
      ['http://crud.test/v1', 'polizas'],
      ['http://crud.test/v1/', '/polizas'],
      ['http://crud.test/v1//', '//polizas'],
    ])('une %p y %p con una sola barra', (base, endpoint) => {
      expect(unirUrl(base, endpoint)).toBe('http://crud.test/v1/polizas');
    });

    it('sin endpoint deja la base con barra final', () => {
      expect(unirUrl('http://crud.test/v1')).toBe('http://crud.test/v1/');
    });
  });

  describe('construirUrl', () => {
    it.each([
      ['http://crud.test', 'contratos-generales/1'],
      ['http://crud.test/', '/contratos-generales/1'],
      ['http://crud.test/v1', 'contratos-generales/1'],
      ['http://crud.test/v1/', '/contratos-generales/1'],
    ])('une %p y %p sin duplicar versión ni barras', (base, endpoint) => {
      expect(construirUrl(base, endpoint, 'v1')).toBe(
        'http://crud.test/v1/contratos-generales/1',
      );
    });

    it('conserva la consulta del endpoint', () => {
      expect(
        construirUrl('http://proveedores.test/', 'contratistas?id=123&limit=0'),
      ).toBe('http://proveedores.test/contratistas?id=123&limit=0');
      expect(
        construirUrl(
          'http://crud.test',
          'polizas?query=%7B%22activo%22%3Atrue%7D',
          'v1',
        ),
      ).toBe('http://crud.test/v1/polizas?query=%7B%22activo%22%3Atrue%7D');
    });

    it('sin versión no agrega prefijo, solo une con una barra', () => {
      expect(
        construirUrl('http://plantillas.test', '/plantilla/renderizar-pdf'),
      ).toBe('http://plantillas.test/plantilla/renderizar-pdf');
    });
  });
});
