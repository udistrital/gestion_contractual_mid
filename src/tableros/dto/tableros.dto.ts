import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Min } from 'class-validator';

export class ContratosTableroQueryDto {
  @ApiPropertyOptional({
    description:
      'Id del parámetro de vigencia (contrato_general.vigencia_id); sin él trae todas las vigencias',
    example: 6900,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  vigencia_id?: number;

  @ApiPropertyOptional({
    description:
      'Una o varias unidades ejecutoras separadas por coma (contrato_general.unidad_ejecutora_id, Parámetros tipo 146); cada unidad ve solo sus contratos',
    example: '6818',
  })
  @IsOptional()
  @Matches(/^[1-9]\d*(,[1-9]\d*)*$/, {
    message:
      'unidad_ejecutora_id debe ser uno o varios enteros positivos separados por coma',
  })
  unidad_ejecutora_id?: string;
}
