import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDefined,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsPositive,
  IsString,
  MaxLength,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  EVENTOS_CAMBIO_ESTADO_POLIZA,
  EVENTOS_POLIZA,
} from '../maquina-estados-poliza';

// Longitudes de las columnas de gestion_contractual_crud.
export const MAXIMO_MOTIVO = 250;
export const MAXIMO_DOCUMENTO_ENLACE = 50;
export const MAXIMO_USUARIO_ROL = 40;

/**
 * Eventos que nunca reciben documento. enviar-a-jefe lo recibe solo desde RECHAZADA (el acta
 * corregida); eso depende del estado y lo valida el servicio.
 */
const EVENTOS_SIN_DOCUMENTO: string[] = [EVENTOS_POLIZA.RECHAZAR];

@ValidatorConstraint({ name: 'documentoPermitido' })
class DocumentoPermitido implements ValidatorConstraintInterface {
  validate(_valor: unknown, args: ValidationArguments): boolean {
    return !EVENTOS_SIN_DOCUMENTO.includes((args.object as any).evento);
  }

  defaultMessage(): string {
    return 'documento no aplica para rechazar';
  }
}

/** Acta firmada, ya cargada en el gestor documental. */
export class DocumentoActaPolizaDto {
  @ApiProperty({
    example: 170500,
    description: 'Id del documento en el gestor documental',
  })
  @IsInt()
  @IsPositive()
  documento_id: number;

  @ApiProperty({
    example: '3f2c8a90-5d1e-4b7a-9c61-2a8e0f4d7b13',
    maxLength: MAXIMO_DOCUMENTO_ENLACE,
    description: 'Enlace (uuid) del documento en el gestor documental',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAXIMO_DOCUMENTO_ENLACE)
  documento_enlace: string;
}

export class RegistrarEstadoPolizaDto {
  @ApiProperty({
    enum: EVENTOS_CAMBIO_ESTADO_POLIZA,
    example: EVENTOS_POLIZA.REGISTRAR_ACTA,
    description:
      'registrar no se acepta aquí: ocurre al crear la póliza (POST /polizas)',
  })
  @IsIn(EVENTOS_CAMBIO_ESTADO_POLIZA, {
    message: `evento debe ser ${EVENTOS_CAMBIO_ESTADO_POLIZA.join(', ')}; registrar ocurre en POST /polizas`,
  })
  evento: string;

  @ApiProperty({ example: 7 })
  @IsInt()
  @IsPositive()
  usuario_id: number;

  @ApiProperty({ example: 'ABOGADO_CONTRATACION_RECTOR' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAXIMO_USUARIO_ROL)
  usuario_rol: string;

  @ApiPropertyOptional({
    description: 'Obligatorio en rechazar',
    maxLength: MAXIMO_MOTIVO,
  })
  @ValidateIf(
    (o) => o.evento === EVENTOS_POLIZA.RECHAZAR || o.motivo !== undefined,
  )
  @IsString()
  @IsNotEmpty({ message: 'motivo es obligatorio para rechazar' })
  @MaxLength(MAXIMO_MOTIVO)
  motivo?: string;

  @ApiPropertyOptional({
    type: DocumentoActaPolizaDto,
    description:
      'Acta firmada. Obligatorio en registrar-acta (firma del abogado), en enviar-a-jefe desde ' +
      'RECHAZADA (acta corregida y firmada) y en aprobar del jefe (firmas del abogado y del jefe); ' +
      'no se envía en enviar-a-jefe desde REGISTRADA, rechazar ni aprobar del supervisor',
  })
  @ValidateIf(
    (o) =>
      o.evento === EVENTOS_POLIZA.REGISTRAR_ACTA || o.documento !== undefined,
  )
  @IsDefined({ message: 'documento es obligatorio para registrar-acta' })
  @Validate(DocumentoPermitido)
  @IsObject()
  @ValidateNested()
  @Type(() => DocumentoActaPolizaDto)
  documento?: DocumentoActaPolizaDto;
}
