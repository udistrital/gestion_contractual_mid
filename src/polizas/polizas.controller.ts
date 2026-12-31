import {
  Body,
  Controller,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Logger,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PolizasService } from './polizas.service';
import { EstadosPolizaService } from './estados-poliza.service';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';

const RUTA_CRUD = RECURSOS_CRUD.poliza;

const HEADER_AUTORIZACION = {
  name: 'Authorization',
  required: true,
  description: 'Bearer <token de WSO2>: de él se leen los roles del usuario',
};

@ApiTags('polizas')
@Controller('polizas')
export class PolizasController {
  private readonly logger = new Logger(PolizasController.name);

  constructor(
    private readonly polizasService: PolizasService,
    private readonly estadosPoliza: EstadosPolizaService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Consultar pólizas (reenvía a gestion_contractual_crud)',
  })
  @ApiQuery({
    name: 'query',
    required: false,
    description: 'Filtro JSON, ej. {"contrato_general_id":1,"activo":true}',
  })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'offset', required: false })
  @ApiQuery({ name: 'sortBy', required: false })
  @ApiQuery({ name: 'orderBy', required: false, enum: ['ASC', 'DESC'] })
  @ApiQuery({ name: 'fields', required: false })
  @ApiQuery({ name: 'include', required: false })
  @ApiResponse({ status: 200, description: 'Pólizas encontradas' })
  @ApiResponse({ status: 400, description: 'Parámetros inválidos (CRUD)' })
  async consultar(@Query() params: Record<string, any>) {
    try {
      const { body: respuesta } = await this.polizasService.consultar(
        RUTA_CRUD,
        params,
      );
      return respuesta;
    } catch (error) {
      this.logger.error(`Error en consultar: ${error.message}`, error.stack);

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.INTERNAL_SERVER_ERROR,
          Message: 'Error al procesar pólizas',
          Data: null,
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post()
  @ApiOperation({
    summary:
      'Registra una póliza; en Rectoría, con su estado POR_REGISTRAR_ACTA (#447)',
    description:
      'Valida el token, que usuario_rol sea del usuario y registre pólizas en la unidad ' +
      'ejecutora del contrato (abogado de Rectoría o de IDEXUD) y que esa unidad esté ' +
      'autorizada. En Rectoría exige el contrato en MINUTA_APROBADA (6817), crea la póliza y ' +
      'registra POR_REGISTRAR_ACTA; si el estado no se registra, desactiva la póliza (borrado ' +
      'lógico) y responde 502. En IDEXUD solo crea la póliza (Data.estado null), sin estados ' +
      'ni variables POLIZA_*.',
  })
  @ApiHeader(HEADER_AUTORIZACION)
  @ApiBody({
    description:
      'Campos de la póliza del CRUD (CrearPolizaDto) más usuario_id y usuario_rol, que también se guardan en la póliza',
    schema: {
      type: 'object',
      required: ['contrato_general_id', 'usuario_id', 'usuario_rol'],
      properties: {
        contrato_general_id: { type: 'integer', example: 42 },
        numero_poliza: { type: 'string', example: '12-44-101012345' },
        entidad_aseguradora_id: { type: 'integer', example: 9 },
        descripcion: { type: 'string' },
        fecha_inicio: { type: 'string', format: 'date' },
        fecha_fin: { type: 'string', format: 'date' },
        fecha_expedicion: { type: 'string', format: 'date' },
        fecha_aprobacion: { type: 'string', format: 'date' },
        usuario_id: { type: 'integer', example: 7 },
        usuario_rol: { type: 'string', example: 'ABOGADO_CONTRATACION_RECTOR' },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description:
      'Póliza creada; Data.estado es POR_REGISTRAR_ACTA en Rectoría y null en IDEXUD',
  })
  @ApiResponse({ status: 400, description: 'Cuerpo inválido (MID o CRUD)' })
  @ApiResponse({
    status: 401,
    description:
      'Token ausente, inválido o expirado, en la sesión o en gestion_contractual_crud',
  })
  @ApiResponse({
    status: 403,
    description:
      'Rol ajeno al usuario, rol no autorizado o unidad no autorizada',
  })
  @ApiResponse({ status: 404, description: 'El contrato no existe' })
  @ApiResponse({
    status: 422,
    description:
      'Contrato de Rectoría fuera de MINUTA_APROBADA o unidad sin registro de pólizas',
  })
  @ApiResponse({
    status: 500,
    description: 'Rectoría: faltan las variables POLIZA_ESTADO_*_ID',
  })
  @ApiResponse({
    status: 502,
    description:
      'Falla de gestion_contractual_crud (la póliza no queda registrada) o de la autenticación',
  })
  async crear(
    @Body() body: any,
    @Headers('authorization') authorization?: string,
  ) {
    try {
      return await this.estadosPoliza.crearPoliza(body, authorization);
    } catch (error) {
      this.logger.error(`Error en crear: ${error.message}`, error.stack);
      throw this.comoHttp(error);
    }
  }

  @Put(':id')
  @ApiOperation({
    summary: 'Actualiza una póliza editable (#447)',
    description:
      'Valida el token, que usuario_rol sea del usuario y edite pólizas en la unidad ' +
      'ejecutora del contrato, y que esa unidad esté autorizada. En Rectoría solo se edita en ' +
      'POR_REGISTRAR_ACTA, ACTA_REGISTRADA o RECHAZADA (409 en los demás); una póliza sin estados ' +
      'se toma como POR_REGISTRAR_ACTA si el contrato está en MINUTA_APROBADA. Editar en ' +
      'ACTA_REGISTRADA devuelve la póliza a POR_REGISTRAR_ACTA y desactiva el acta (responde ' +
      'acta_desactualizada true; exige usuario_id): primero el estado, luego la póliza y al ' +
      'final el acta, y si falla la póliza se desactiva el estado nuevo. En IDEXUD, sin ' +
      'estados. No permite cambiar el contrato.',
  })
  @ApiParam({ name: 'id', type: 'number', description: 'ID de la póliza' })
  @ApiHeader(HEADER_AUTORIZACION)
  @ApiBody({
    description:
      'Mismo body que PUT /polizas/:id del CRUD (parcial) más usuario_rol (obligatorio) y usuario_id (obligatorio si la póliza está en ACTA_REGISTRADA)',
    schema: {
      type: 'object',
      required: ['usuario_rol'],
      properties: {
        numero_poliza: { type: 'string' },
        fecha_aprobacion: { type: 'string', format: 'date' },
        usuario_id: { type: 'integer', example: 7 },
        usuario_rol: { type: 'string', example: 'ABOGADO_CONTRATACION_RECTOR' },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      'Póliza actualizada; en Rectoría con acta_desactualizada (y, si era ACTA_REGISTRADA, estado, actas_desactivadas y actas_sin_desactivar)',
  })
  @ApiResponse({
    status: 400,
    description: 'id no entero, cuerpo inválido o cambio de contrato',
  })
  @ApiResponse({
    status: 401,
    description:
      'Token ausente, inválido o expirado, en la sesión o en gestion_contractual_crud',
  })
  @ApiResponse({
    status: 403,
    description:
      'Rol ajeno al usuario, rol no autorizado o unidad no autorizada',
  })
  @ApiResponse({ status: 404, description: 'Póliza no encontrada' })
  @ApiResponse({
    status: 409,
    description: 'La póliza no está en un estado editable',
  })
  @ApiResponse({ status: 422, description: 'Unidad sin registro de pólizas' })
  @ApiResponse({
    status: 500,
    description:
      'Rectoría: faltan las variables POLIZA_ESTADO_*_ID (o POLIZA_TIPO_DOCUMENTO_ACTA_ID al editar en ACTA_REGISTRADA)',
  })
  @ApiResponse({
    status: 502,
    description: 'Falla de gestion_contractual_crud o de la autenticación',
  })
  async actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: any,
    @Headers('authorization') authorization?: string,
  ) {
    try {
      return await this.estadosPoliza.actualizarPoliza(id, body, authorization);
    } catch (error) {
      this.logger.error(`Error en actualizar: ${error.message}`, error.stack);
      throw this.comoHttp(error);
    }
  }

  private comoHttp(error: unknown): HttpException {
    if (error instanceof HttpException) return error;
    return new HttpException(
      {
        Success: false,
        Status: HttpStatus.INTERNAL_SERVER_ERROR,
        Message: 'Error al procesar pólizas',
        Data: null,
      },
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}
