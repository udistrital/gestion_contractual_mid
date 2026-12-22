import { BadRequestException, HttpStatus, PipeTransform } from '@nestjs/common';
import { CONTRATO_ID_MAXIMO } from '../utils/contrato-id.pipe';

export const MENSAJE_POLIZA_ID_INVALIDO =
  'El id de la póliza (poliza_id) es obligatorio y debe ser un entero positivo';

// Lee el parámetro de consulta obligatorio `poliza_id` con las mismas reglas que
// `ContratoIdPipe`: la llave de poliza también es SERIAL (int4).
export class PolizaIdPipe implements PipeTransform<unknown, number> {
  transform(valor: unknown): number {
    if (
      typeof valor !== 'string' ||
      !/^[1-9]\d{0,9}$/.test(valor) ||
      Number(valor) > CONTRATO_ID_MAXIMO
    ) {
      throw new BadRequestException({
        Success: false,
        Status: HttpStatus.BAD_REQUEST,
        Message: MENSAJE_POLIZA_ID_INVALIDO,
        Data: null,
      });
    }
    return Number(valor);
  }
}
