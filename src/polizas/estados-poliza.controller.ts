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
      'Devuelve estado, historial, acta vigente y acciones del usuario. Una póliza de Rectoría ' +
      'sin estados y con el contrato en MINUTA_APROBADA se toma como POR_REGISTRAR_ACTA ' +
      '(estado.inferido true, historial vacío); sin estados y con el contrato en otro estado, ' +
      'estado null. Una póliza de una unidad sin el flujo (IDEXUD) responde flujo false sin ' +
      'estados. Las acciones dependen de los roles del token y de la unidad ejecutora del ' +
      'contrato; cada acción trae el rol que se envía como usuario_rol. Las del supervisor se ofrecen solo al supervisor principal del contrato (el ' +
      'activo de menor id, comparando su documento con el del token). Si eso no se puede ' +
      'verificar (contrato sin supervisor, servicio caído), responde igual con un aviso.',
  })
  @ApiQuery(QUERY_POLIZA_ID)
  @ApiHeader(HEADER_AUTORIZACION)
  @ApiResponse({ status: 200, description: 'Estados de la póliza' })
  @ApiResponse({ status: 400, description: 'poliza_id inválido' })
  @ApiResponse({
    status: 401,
    description:
      'Token ausente, inválido o expirado, en la sesión o en gestion_contractual_crud',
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
      'Eventos (Rectoría): registrar-acta (abogado, desde POR_REGISTRAR_ACTA, con documento: el ' +
      'acta firmada); enviar-a-jefe (abogado: desde ACTA_REGISTRADA exige un acta activa y va sin ' +
      'documento; desde RECHAZADA exige documento, el acta corregida y firmada, que reemplaza ' +
      'la anterior: la póliza se mantiene en RECHAZADA hasta este envío); aprobar del jefe (desde EN_REVISION_JEFE, con documento: el acta ' +
      'con las dos firmas; registra ACTA_APROBADA_JEFE y enseguida EN_REVISION_SUPERVISOR); ' +
      'rechazar (jefe desde EN_REVISION_JEFE o supervisor desde EN_REVISION_SUPERVISOR, con ' +
      'motivo; sin POLIZA_ROL_SUPERVISOR el paso del supervisor está deshabilitado y responde ' +
      '403). EN_REVISION_SUPERVISOR es el último estado. registrar ocurre solo en ' +
      'POST /polizas. El acta ' +
      'nueva se registra antes del estado y las anteriores se desactivan después: la póliza ' +
      'nunca queda en revisión sin acta. Si falla EN_REVISION_SUPERVISOR, responde 502 y la ' +
      'póliza queda en ACTA_APROBADA_JEFE: repetir aprobar completa solo ese paso. El ' +
      'supervisor debe ser el principal del contrato: el supervisor activo de menor id, cuyo ' +
      'documento coincide con el que autenticacion_mid devuelve para el token.',
  })
  @ApiQuery(QUERY_POLIZA_ID)
  @ApiHeader(HEADER_AUTORIZACION)
  @ApiBody({ type: RegistrarEstadoPolizaDto })
  @ApiResponse({ status: 201, description: 'Evento registrado' })
  @ApiResponse({
    status: 400,
    description:
      'Cuerpo inválido, evento no aceptado, motivo o documento faltante o que no aplica',
  })
  @ApiResponse({
    status: 401,
    description:
      'Token ausente, inválido o expirado, en la sesión o en gestion_contractual_crud',
  })
  @ApiResponse({
    status: 403,
    description:
      'Rol ajeno al usuario, rol no autorizado, unidad no autorizada, el usuario no es el supervisor principal del contrato o el paso del supervisor está deshabilitado (sin POLIZA_ROL_SUPERVISOR)',
  })
  @ApiResponse({
    status: 404,
    description: 'La póliza no existe o está inactiva',
  })
  @ApiResponse({
    status: 409,
    description:
      'El estado actual no permite el evento (no permitido o repetido) o enviar-a-jefe sin acta activa',
  })
  @ApiResponse({
    status: 422,
    description:
      'La unidad ejecutora no tiene este flujo (IDEXUD), o el contrato no tiene supervisor activo o su principal no tiene documento',
  })
  @ApiResponse({
    status: 500,
    description:
      'Faltan POLIZA_ESTADO_*_ID, POLIZA_TIPO_DOCUMENTO_ACTA_ID o, en acciones del supervisor, POLIZA_ROL_SUPERVISOR',
  })
  @ApiResponse({
    status: 502,
    description:
      'Falla de gestion_contractual_crud, WSO2 o autenticacion_mid; en aprobar del jefe, también si ' +
      'quedó en ACTA_APROBADA_JEFE sin pasar a EN_REVISION_SUPERVISOR (repetir aprobar)',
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
