import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CONTRATO_ID_MAXIMO } from '../utils/contrato-id.pipe';
import { RegistrarEstadoPolizaDto } from './dto/registrar-estado-poliza.dto';
import { EstadosPolizaService } from './estados-poliza.service';
import { PolizaIdPipe } from './poliza-id.pipe';

const QUERY_POLIZA_ID = {
  name: 'poliza_id',
  required: true,
  description: 'Id de la póliza',
  schema: {
    type: 'integer' as const,
    format: 'int32',
    minimum: 1,
    maximum: CONTRATO_ID_MAXIMO,
    example: 12,
  },
};

const HEADER_AUTORIZACION = {
  name: 'Authorization',
  required: true,
  description: 'Bearer <token de WSO2>: de él se leen los roles del usuario',
};

@ApiTags('polizas')
@Controller('polizas/estados')
export class EstadosPolizaController {
  constructor(private readonly estadosPoliza: EstadosPolizaService) {}

  @Get()
  @ApiOperation({
    summary:
      'Estado actual, historial y acciones permitidas de la póliza (#447)',
    description:
      'Una póliza sin estados (registrada antes del flujo) responde 200 con estado null, ' +
      'historial vacío y sin acciones. Las acciones dependen de los roles del token y de la ' +
      'unidad ejecutora del contrato; un usuario sin unidad autorizada no recibe acciones.',
  })
  @ApiQuery(QUERY_POLIZA_ID)
  @ApiHeader(HEADER_AUTORIZACION)
  @ApiResponse({ status: 200, description: 'Estados de la póliza' })
  @ApiResponse({ status: 400, description: 'poliza_id inválido' })
  @ApiResponse({
    status: 401,
    description: 'Token ausente, inválido o expirado',
  })
  @ApiResponse({
    status: 404,
    description: 'La póliza no existe o está inactiva',
  })
  @ApiResponse({
    status: 500,
    description: 'Faltan las variables POLIZA_ESTADO_*_ID',
  })
  @ApiResponse({
    status: 502,
    description: 'Falla de gestion_contractual_crud o de la autenticación',
  })
  consultar(
    @Query('poliza_id', PolizaIdPipe) polizaId: number,
    @Headers('authorization') authorization?: string,
  ) {
    return this.estadosPoliza.consultarEstados(polizaId, authorization);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Registra un evento del acta de aprobación de póliza (#447, Rectoría)',
    description:
      'Eventos: enviar-a-jefe (abogado, desde REGISTRADA o DEVUELTA, con el acta firmada en ' +
      'documento) y devolver (jefe, desde EN_REVISION_JEFE, con motivo). registrar ocurre solo ' +
      'en POST /polizas. Al enviar al jefe registra el acta en documento_contrato ' +
      '(entidad_tipo poliza), luego el estado y por último desactiva las actas anteriores: la ' +
      'póliza nunca queda en revisión sin acta. Si no se pueden desactivar las anteriores, ' +
      'responde 201 y las lista en actas_sin_desactivar.',
  })
  @ApiQuery(QUERY_POLIZA_ID)
  @ApiHeader(HEADER_AUTORIZACION)
  @ApiBody({ type: RegistrarEstadoPolizaDto })
  @ApiResponse({ status: 201, description: 'Evento registrado' })
  @ApiResponse({
    status: 400,
    description:
      'Cuerpo inválido, evento no aceptado, sin motivo o sin documento',
  })
  @ApiResponse({
    status: 401,
    description: 'Token ausente, inválido o expirado',
  })
  @ApiResponse({
    status: 403,
    description:
      'Rol ajeno al usuario, rol no autorizado o unidad no autorizada',
  })
  @ApiResponse({
    status: 404,
    description: 'La póliza no existe o está inactiva',
  })
  @ApiResponse({
    status: 409,
    description:
      'El estado actual no permite el evento (no permitido o repetido)',
  })
  @ApiResponse({
    status: 422,
    description: 'La unidad ejecutora no tiene este flujo',
  })
  @ApiResponse({
    status: 500,
    description: 'Faltan POLIZA_ESTADO_*_ID o POLIZA_TIPO_DOCUMENTO_ACTA_ID',
  })
  @ApiResponse({
    status: 502,
    description: 'Falla de gestion_contractual_crud o de la autenticación',
  })
  registrar(
    @Query('poliza_id', PolizaIdPipe) polizaId: number,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
    cambio: RegistrarEstadoPolizaDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.estadosPoliza.registrarEvento(polizaId, cambio, authorization);
  }
}
