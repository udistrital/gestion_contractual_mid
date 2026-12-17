import type { IncomingHttpHeaders } from 'http';

// Cabeceras de autorización o propias de WSO2 de las que se registra un extracto.
const CABECERAS_CON_EXTRACTO =
  /^(authorization|x-jwt-assertion|x-wso2-.+|internal-key|activityid)$/;
const ESQUEMAS = /^(Bearer|Basic|Digest|ApiKey)\s+(.+)$/i;
const MAXIMO_VISIBLE = 10;

// Nunca devuelve el valor completo: máximo 10 caracteres y, si el valor es
// corto, como mucho la mitad.
function extracto(valor: string): string {
  const limpio = valor.trim();
  const [, esquema, credencial] = ESQUEMAS.exec(limpio) ?? [
    null,
    'sin esquema',
    limpio,
  ];
  const visibles = Math.min(MAXIMO_VISIBLE, Math.floor(credencial.length / 2));
  return `${esquema} ${credencial.slice(0, visibles)}...`;
}

/**
 * Describe las cabeceras de una solicitud para el log: los nombres de todas y,
 * solo para authorization y las de WSO2 que vengan, el esquema y los primeros
 * caracteres.
 */
export function describirCabeceras(headers: IncomingHttpHeaders = {}): string {
  const nombres = Object.keys(headers);
  const extractos = nombres
    .filter((nombre) => CABECERAS_CON_EXTRACTO.test(nombre.toLowerCase()))
    .map((nombre) => {
      const valor = headers[nombre];
      const texto = Array.isArray(valor) ? valor[0] : valor;
      return `${nombre}=${extracto(String(texto ?? ''))}`;
    });

  return [`cabeceras: ${nombres.join(', ')}`, ...extractos].join(' | ');
}
