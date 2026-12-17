import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

// Clases solo de documentación (@ApiBody): describen el cuerpo que envía
// gestion_contractual_mf. Los endpoints reciben Record<string, any> y reenvían el
// cuerpo al CRUD sin validarlo ni filtrarlo contra estas clases.

class DatosBasicosContratoBody {
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro tipo de compromiso',
  })
  tipo_compromiso_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro tipo de contrato',
  })
  tipo_contrato_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro perfil del contratista. null si no aplica',
  })
  perfil_contratista_id?: number | null;

  @ApiPropertyOptional({
    type: 'string',
    format: 'date-time',
    nullable: true,
    description:
      'Día de suscripción de los estudios, con la hora en cero (AAAA-MM-DDT00:00:00Z)',
  })
  fecha_suscripcion_estudio?: string | null;

  @ApiPropertyOptional({
    type: 'boolean',
    nullable: true,
    description: 'Indica si el contrato requiere póliza',
  })
  aplica_poliza?: boolean | null;

  @ApiPropertyOptional({
    oneOf: [{ type: 'integer' }, { type: 'string' }],
    nullable: true,
    description:
      'Vigencia del convenio: id elegido o texto vacío. El MF lo envía, pero el CRUD no lo guarda en contrato_general',
  })
  vigencia_convenio?: number | string | null;

  @ApiPropertyOptional({
    oneOf: [{ type: 'integer' }, { type: 'string' }],
    nullable: true,
    description:
      'Convenio: id elegido o texto vacío. El MF lo envía, pero el CRUD no lo guarda en contrato_general',
  })
  convenio?: number | string | null;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description:
      'Nombre del convenio. El MF lo envía, pero el CRUD no lo guarda en contrato_general',
  })
  nombre_convenio?: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro modalidad de selección',
  })
  modalidad_seleccion_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro tipología específica',
  })
  tipologia_especifica_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro régimen de contratación',
  })
  regimen_contratacion_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro procedimiento',
  })
  procedimiento_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Plazo de ejecución, en la unidad de unidad_ejecucion_id',
  })
  plazo_ejecucion?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description:
      'Id del parámetro unidad de ejecución del plazo (días, meses, años)',
  })
  unidad_ejecucion_id?: number | null;
}

export class CrearContratoBody extends DatosBasicosContratoBody {
  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'Id del parámetro unidad ejecutora',
  })
  unidad_ejecutora_id: number;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'Id del parámetro vigencia',
  })
  vigencia_id: number;

  @ApiPropertyOptional({
    type: 'string',
    maxLength: 50,
    nullable: true,
    description:
      'Consecutivo que entrega POST /contratos-generales/consecutivo. Es único por unidad ejecutora y vigencia',
  })
  consecutivo_elaboracion?: string | null;
}

export class ActualizarContratoBody extends DatosBasicosContratoBody {
  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    description: 'Id del parámetro unidad ejecutora',
  })
  unidad_ejecutora_id?: number;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro tipo de gasto',
  })
  tipo_gasto_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro origen del presupuesto',
  })
  origen_presupuesto_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro tema de gasto o inversión',
  })
  tema_gasto_inversion_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro medio de pago',
  })
  medio_pago_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro tipo de moneda',
  })
  tipo_moneda_id?: number | null;

  @ApiPropertyOptional({
    type: 'number',
    nullable: true,
    description: 'Valor del contrato en pesos',
  })
  valor_pesos?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro origen de los recursos',
  })
  origen_recursos_id?: number | null;

  @ApiPropertyOptional({
    type: 'boolean',
    nullable: true,
    description:
      'Indica si el contrato lleva cláusula de registro presupuestal',
  })
  clausula_registro_presupuestal?: boolean | null;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description: 'Forma de pago (HTML)',
  })
  modo_pago?: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id de la dependencia solicitante',
  })
  dependencia_solicitante_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro tipo y alcance del control (supervisión)',
  })
  tipo_control_id?: number | null;

  @ApiPropertyOptional({
    type: 'string',
    maxLength: 20,
    nullable: true,
    description: 'Número de documento del contratista',
  })
  proveedor_numero_documento?: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del tipo de persona del contratista',
  })
  tipo_persona_id?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description: 'Id del parámetro clase de contratista',
  })
  clase_proveedor_id?: number | null;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description: 'Objeto del contrato',
  })
  objeto?: string | null;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description: 'Justificación del contrato',
  })
  justificacion?: string | null;

  @ApiPropertyOptional({
    type: 'string',
    nullable: true,
    description: 'Actividades u obligaciones específicas',
  })
  actividades?: string | null;
}

// Datos ficticios; los ids son de los parámetros del ambiente de pruebas.
export const EJEMPLO_CREAR_CONTRATO = {
  unidad_ejecutora_id: 6818,
  vigencia_id: 7087,
  consecutivo_elaboracion: 'PRUEBA-430',
  tipo_compromiso_id: 6535,
  tipo_contrato_id: 6546,
  perfil_contratista_id: 6689,
  fecha_suscripcion_estudio: '2026-12-01T00:00:00Z',
  aplica_poliza: true,
  modalidad_seleccion_id: 6585,
  tipologia_especifica_id: 6572,
  regimen_contratacion_id: 6593,
  procedimiento_id: 6599,
  plazo_ejecucion: 6,
  unidad_ejecucion_id: 180,
};

export const EJEMPLO_ACTUALIZAR_CONTRATO = {
  objeto:
    'PRUEBA: prestar servicios profesionales de apoyo a la gestión (dato ficticio)',
  justificacion: 'PRUEBA: justificación ficticia para verificar el servicio',
  actividades:
    'PRUEBA: 1. Elaborar un informe mensual de actividades (dato ficticio)',
};
