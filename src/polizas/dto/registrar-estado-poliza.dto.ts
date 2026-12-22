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
    example: 'f3a1c2d4-…',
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
    example: EVENTOS_POLIZA.ENVIAR_A_JEFE,
    description:
      'registrar no se acepta aquí: ocurre al crear la póliza (POST /polizas)',
  })
  @IsIn(EVENTOS_CAMBIO_ESTADO_POLIZA, {
    message: `evento debe ser ${EVENTOS_CAMBIO_ESTADO_POLIZA.join(' o ')}; registrar ocurre en POST /polizas`,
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
    description: 'Obligatorio en devolver',
    maxLength: MAXIMO_MOTIVO,
  })
  @ValidateIf(
    (o) => o.evento === EVENTOS_POLIZA.DEVOLVER || o.motivo !== undefined,
  )
  @IsString()
  @IsNotEmpty({ message: 'motivo es obligatorio para devolver' })
  @MaxLength(MAXIMO_MOTIVO)
  motivo?: string;

  @ApiPropertyOptional({
    type: DocumentoActaPolizaDto,
    description: 'Obligatorio en enviar-a-jefe: el acta firmada por el abogado',
  })
  @ValidateIf(
    (o) =>
      o.evento === EVENTOS_POLIZA.ENVIAR_A_JEFE || o.documento !== undefined,
  )
  @IsDefined({ message: 'documento es obligatorio para enviar-a-jefe' })
  @IsObject()
  @ValidateNested()
  @Type(() => DocumentoActaPolizaDto)
  documento?: DocumentoActaPolizaDto;
}
