// Armado de URLs hacia los servicios externos.
//
// Las variables de entorno no siguen una sola convención: unas traen la
// versión (http://host/v1/) y otras no (http://host), y unas terminan en barra
// y otras no. Estas funciones producen la misma URL en todos los casos.

// Un segmento de versión en la ruta: v1, v2, ...
const PATRON_VERSION = /^v\d+$/i;

export class ErrorConfiguracionUrl extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'ErrorConfiguracionUrl';
  }
}

const sinBarrasFinales = (texto: string): string => texto.replace(/\/+$/, '');
const sinBarrasIniciales = (texto: string): string => texto.replace(/^\/+/, '');

// Acepta 'v1', '/v1' o 'v1/' y devuelve 'v1'.
const normalizarVersion = (version: string): string => {
  const limpia = sinBarrasIniciales(sinBarrasFinales(version.trim()));
  if (!PATRON_VERSION.test(limpia)) {
    throw new ErrorConfiguracionUrl(`Versión de servicio inválida: ${version}`);
  }
  return limpia.toLowerCase();
};

// Comprueba que la base tenga esquema http(s) y host. El mensaje no incluye
// la URL para no exponerla.
const validarBase = (base: string): URL => {
  if (!base || !base.trim()) {
    throw new ErrorConfiguracionUrl('URL base no configurada');
  }
  let url: URL;
  try {
    url = new URL(base.trim());
  } catch {
    throw new ErrorConfiguracionUrl('URL base inválida');
  }
  if (!['http:', 'https:'].includes(url.protocol) || !url.host) {
    throw new ErrorConfiguracionUrl('URL base inválida');
  }
  return url;
};

// Versiones presentes en la ruta de la base. Ej.: http://host/api/v1/ -> ['v1']
export const versionesEnBase = (base: string): string[] =>
  validarBase(base)
    .pathname.split('/')
    .filter((segmento) => PATRON_VERSION.test(segmento))
    .map((segmento) => segmento.toLowerCase());

// Devuelve la base sin barra final y con la versión requerida.
// - Sin versión requerida: la base tal cual.
// - La ruta ya trae una versión (la misma u otra): la base tal cual. Si es
//   otra, quien llama decide si avisa (ver versionDistinta).
// - La ruta no trae versión: se agrega al final.
export const normalizarBase = (base: string, version?: string): string => {
  validarBase(base);
  const limpia = sinBarrasFinales(base.trim());
  if (!version) return limpia;

  const requerida = normalizarVersion(version);
  return versionesEnBase(limpia).length > 0 ? limpia : `${limpia}/${requerida}`;
};

// Versión distinta de la requerida que trae la base, o null si no hay conflicto.
export const versionDistinta = (
  base: string,
  version?: string,
): string | null => {
  if (!version) return null;
  const requerida = normalizarVersion(version);
  const presentes = versionesEnBase(base);
  if (presentes.length === 0 || presentes.includes(requerida)) return null;
  return presentes[presentes.length - 1];
};

// Une base y endpoint con una sola barra. El endpoint puede traer su propia
// consulta (?a=1); los parámetros adicionales van en `params` de axios.
export const unirUrl = (base: string, endpoint = ''): string =>
  `${sinBarrasFinales(base.trim())}/${sinBarrasIniciales(endpoint.trim())}`;

// URL completa de una petición: base normalizada + endpoint.
export const construirUrl = (
  base: string,
  endpoint = '',
  version?: string,
): string => unirUrl(normalizarBase(base, version), endpoint);
