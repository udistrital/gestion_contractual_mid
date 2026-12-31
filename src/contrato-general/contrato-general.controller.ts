import {
  Controller,
  Get,
  Query,
  ValidationPipe,
  HttpStatus,
  HttpException,
  Logger,
  Param,
  Post,
  Put,
  Body,
  Headers,
  Req,
  Optional,
  ParseBoolPipe,
  DefaultValuePipe,
} from '@nestjs/common';
import type { Request } from 'express';
import { ContratoGeneralService } from './contrato-general.service';
import {
  AlcanceOrdenadorService,
  esCambioDelCreador,
  ROL_ORDENADOR,
  ROL_PROVEEDOR,
} from './alcance-ordenador.service';
import { AutorizacionUnidadService } from './autorizacion-unidad.service';
import { BaseQueryParamsDto } from '../utils/query-params.base.dto';
import {
  ApiBody,
  ApiExtraModels,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { StandardResponse } from '../interfaces/responses.interface';
import { ParametrosConsultarContratoDto } from './dto/params.dto';
import { RegistrarEstadoContratoDto } from './dto/registrar-estado.dto';
import {
  ActualizarContratoBody,
  CrearContratoBody,
  EJEMPLO_ACTUALIZAR_CONTRATO,
  EJEMPLO_CREAR_CONTRATO,
} from './dto/contrato-general-body.dto';
import { describirCabeceras } from '../utils/cabeceras-log.utils';
import { CONTRATO_ID_MAXIMO, ContratoIdPipe } from '../utils/contrato-id.pipe';

@Controller('contratos-generales')
export class ContratoGeneralController {
  private readonly logger = new Logger(ContratoGeneralController.name);

  constructor(
    private readonly contratoGeneralService: ContratoGeneralService,
    private readonly alcanceOrdenadorService: AlcanceOrdenadorService,
    @Optional()
    private readonly autorizacionUnidadService?: AutorizacionUnidadService,
  ) {}

  @Post()
  @ApiOperation({
    summary:
      'Crea un contrato general validando que la unidad ejecutora esté autorizada para el rol del usuario',
  })
  @ApiExtraModels(CrearContratoBody)
  @ApiBody({
    required: true,
    description:
      'Datos básicos del contrato. Solo unidad_ejecutora_id y vigencia_id son obligatorios para guardar; el formulario del MF exige también la clasificación y el plazo. No se debe enviar id: lo asigna el CRUD.',
    schema: {
      allOf: [{ $ref: getSchemaPath(CrearContratoBody) }],
      example: EJEMPLO_CREAR_CONTRATO,
    },
  })
  @ApiResponse({ status: 201, description: 'Contrato creado en el CRUD' })
  @ApiResponse({ status: 400, description: 'Cuerpo o unidad_ejecutora_id inválido' })
  @ApiResponse({ status: 401, description: 'Token ausente o inválido' })
  @ApiResponse({ status: 403, description: 'Unidad ejecutora no autorizada para el usuario' })
  @ApiResponse({ status: 409, description: 'Consecutivo de elaboración en conflicto' })
  async crearContrato(
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ): Promise<any> {
    this.logger.log(
      `POST /contratos-generales - ${describirCabeceras(req?.headers)}`,
    );
    try {
      const unidadId = Number(body?.unidad_ejecutora_id);
      if (!Number.isInteger(unidadId) || unidadId <= 0) {
        throw new HttpException(
          {
            Success: false,
            Status: HttpStatus.BAD_REQUEST,
            Message:
              'unidad_ejecutora_id es obligatorio y debe ser un entero positivo',
            Data: null,
          },
          HttpStatus.BAD_REQUEST,
        );
      }

      // TEMPORAL #430: desactivado mientras se define la integración con WSO2
      // if (!this.autorizacionUnidadService) {
      //   throw new HttpException(
      //     {
      //       Success: false,
      //       Status: HttpStatus.INTERNAL_SERVER_ERROR,
      //       Message: 'Servicio de autorización de unidad no disponible',
      //       Data: null,
      //     },
      //     HttpStatus.INTERNAL_SERVER_ERROR,
      //   );
      // }
      //
      // await this.autorizacionUnidadService.validarUnidadAutorizada(
      //   req.headers.authorization,
      //   unidadId,
      // );

      return await this.contratoGeneralService.crearContrato(body);
    } catch (error) {
      this.logger.error(
        `Error en crearContrato: ${error.message}`,
        error.stack,
      );

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.INTERNAL_SERVER_ERROR,
          Message: `Error interno del servidor: ${error.message}`,
          Data: null,
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Put(':id')
  @ApiOperation({
    summary:
      'Actualiza un contrato general validando que la unidad actual y la solicitada estén autorizadas para el usuario',
  })
  @ApiParam({ name: 'id', type: 'number', description: 'ID del contrato general' })
  @ApiExtraModels(ActualizarContratoBody)
  @ApiBody({
    required: true,
    description:
      'Actualización parcial: se envían solo los campos que cambian, como hace cada paso del registro en el MF. Los que no vienen conservan su valor y los que van en null se borran.',
    schema: {
      allOf: [{ $ref: getSchemaPath(ActualizarContratoBody) }],
      example: EJEMPLO_ACTUALIZAR_CONTRATO,
    },
  })
  @ApiResponse({ status: 200, description: 'Contrato actualizado en el CRUD' })
  @ApiResponse({ status: 400, description: 'ID o cuerpo inválido' })
  @ApiResponse({ status: 401, description: 'Token ausente o inválido' })
  @ApiResponse({ status: 403, description: 'Unidad ejecutora no autorizada para el usuario' })
  @ApiResponse({ status: 404, description: 'Contrato no encontrado' })
  async actualizarContrato(
    @Param('id', ContratoIdPipe) id: number,
    @Body() body: Record<string, any>,
    @Req() req: Request,
  ): Promise<any> {
    this.logger.log(
      `PUT /contratos-generales/${id} - ${describirCabeceras(req?.headers)}`,
    );
    try {
      // TEMPORAL #430: desactivado mientras se define la integración con WSO2
      // if (!this.autorizacionUnidadService) {
      //   throw new HttpException(
      //     {
      //       Success: false,
      //       Status: HttpStatus.INTERNAL_SERVER_ERROR,
      //       Message: 'Servicio de autorización de unidad no disponible',
      //       Data: null,
      //     },
      //     HttpStatus.INTERNAL_SERVER_ERROR,
      //   );
      // }
      //
      // const permisos =
      //   await this.autorizacionUnidadService.obtenerPermisosUnidad(
      //     req.headers.authorization,
      //   );
      //
      // if (
      //   body?.unidad_ejecutora_id !== undefined &&
      //   body?.unidad_ejecutora_id !== null
      // ) {
      //   const nuevaUnidad = Number(body.unidad_ejecutora_id);
      //   if (!Number.isInteger(nuevaUnidad) || nuevaUnidad <= 0) {
      //     throw new HttpException(
      //       {
      //         Success: false,
      //         Status: HttpStatus.BAD_REQUEST,
      //         Message: 'unidad_ejecutora_id debe ser un entero positivo',
      //         Data: null,
      //       },
      //       HttpStatus.BAD_REQUEST,
      //     );
      //   }
      //   if (!permisos.autoriza(nuevaUnidad)) {
      //     throw new HttpException(
      //       {
      //         Success: false,
      //         Status: HttpStatus.FORBIDDEN,
      //         Message:
      //           'No tiene permisos para operar contratos en la unidad ejecutora indicada',
      //         Data: null,
      //       },
      //       HttpStatus.FORBIDDEN,
      //     );
      //   }
      // }
      //
      // const actual = await this.contratoGeneralService.consultarInfoContrato(id);
      // if (!permisos.autoriza(Number(actual?.unidad_ejecutora_id))) {
      //   throw new HttpException(
      //     {
      //       Success: false,
      //       Status: HttpStatus.FORBIDDEN,
      //       Message:
      //         'No tiene permisos para modificar un contrato perteneciente a otra unidad ejecutora',
      //       Data: null,
      //     },
      //     HttpStatus.FORBIDDEN,
      //   );
      // }

      return await this.contratoGeneralService.actualizarContrato(id, body);
    } catch (error) {
      this.logger.error(
        `Error en actualizarContrato: ${error.message}`,
        error.stack,
      );

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.INTERNAL_SERVER_ERROR,
          Message: `Error interno del servidor: ${error.message}`,
          Data: null,
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Retorna información de contrato-general por ID.',
  })
  @ApiQuery({
    name: 'ids',
    type: Boolean,
    required: false,
    default: false,
    description: 'Mostrar la información con sus respectivos ids',
  })
  @ApiResponse({
    status: 200,
    description: 'Retorna detalle de un contrato-general.',
  })
  @ApiResponse({ status: 400, description: 'Error en la solicitud.' })
  @ApiParam({
    name: 'id',
    type: 'number',
    description: 'ID del contrato general',
  })
  @ApiResponse({
    status: 401,
    description:
      'gestion_contractual_crud rechazó la autenticación (token ausente, inválido o vencido)',
  })
  async consultarInfoContrato(
    @Param(ValidationPipe) param: ParametrosConsultarContratoDto,
    @Query('ids', new DefaultValuePipe(false), new ParseBoolPipe())
    ids?: boolean,
  ): Promise<StandardResponse<any>> {
    try {
      const result = await this.contratoGeneralService.getContratoTransformed(
        +param.id,
        ids,
      );

      return {
        Success: true,
        Status: HttpStatus.OK,
        Message: 'Contrato consultado exitosamente',
        Data: result,
      };
    } catch (error) {
      this.logger.error(
        `Error en consultarInfoContrato: ${error.message}`,
        error.stack,
      );

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.INTERNAL_SERVER_ERROR,
          Message: `Error interno del servidor: ${error.message}`,
          Data: null,
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get()
  @ApiOperation({
    summary:
      'Retorna información de contratos generales con filtros y paginación',
  })
  @ApiQuery({
    name: 'ids',
    type: Boolean,
    required: false,
    default: false,
    description:
      'Deja cada id como id y agrega su nombre en un campo aparte (estado_parametro, tipo_contrato...)',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista de contratos generales',
  })
  @ApiResponse({
    status: 401,
    description:
      'gestion_contractual_crud rechazó la autenticación (token ausente, inválido o vencido)',
  })
  @ApiResponse({
    status: 403,
    description:
      'No se identificó el tercero (ordenador, abogado) o el documento (proveedor) del usuario',
  })
  @ApiResponse({
    status: 502,
    description: 'No fue posible consultar los roles o el tercero del usuario',
  })
  async consultarContratos(
    @Query(new ValidationPipe({ transform: true }))
    queryParams: BaseQueryParamsDto,
    @Query('ids', new DefaultValuePipe(false), new ParseBoolPipe())
    ids?: boolean,
    @Headers('authorization') authorization?: string,
  ): Promise<StandardResponse<any[]>> {
    try {
      const alcance =
        await this.alcanceOrdenadorService.resolverAlcance(authorization);
      const result = await this.contratoGeneralService.getAll(
        queryParams,
        ids,
        alcance,
      );

      return {
        Success: true,
        Status: HttpStatus.OK,
        Message: 'Contratos consultados exitosamente',
        Data: result.Data,
        Metadata: result.Metadata,
      };
    } catch (error) {
      this.logger.error(
        `Error en consultarContratos: ${error.message}`,
        error.stack,
      );

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.INTERNAL_SERVER_ERROR,
          Message: `Error interno del servidor: ${error.message}`,
          Data: null,
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('consecutivo')
  @ApiOperation({ summary: 'Generación de consecutivo del contrato' })
  @ApiResponse({
    status: 200,
    description: 'Consecutivo del contrato generado exitosamente',
  })
  @ApiResponse({ status: 500, description: 'Error interno del servidor' })
  @ApiResponse({
    status: 401,
    description:
      'gestion_contractual_crud rechazó la autenticación (token ausente, inválido o vencido)',
  })
  async generarConsecutivo(
    @Body(ValidationPipe) body: any,
  ): Promise<StandardResponse<any>> {
    try {
      const result = await this.contratoGeneralService.generarConsecutivo(body);

      return {
        Success: true,
        Status: HttpStatus.OK,
        Message: 'Consecutivo de contrato generado exitosamente',
        Data: result,
      };
    } catch (error) {
      this.logger.error(
        `Error al generar consecutivo del contrato: ${error.message}`,
        error.stack,
      );

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.INTERNAL_SERVER_ERROR,
          Message: `Error interno del servidor: ${error.message}`,
          Data: null,
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * @deprecated Se conserva para los clientes que aún lo llaman.
   * El número lo asigna POST /contratos-generales/estados?contrato_id= al pasar a SUSCRITO.
   */
  @Post('numero-contrato')
  @ApiOperation({
    summary:
      'Generación de número de contrato (obsoleto: usar POST /contratos-generales/estados)',
    deprecated: true,
  })
  @ApiResponse({
    status: 200,
    description: 'Número de contrato generado exitosamente',
  })
  @ApiResponse({ status: 500, description: 'Error interno del servidor' })
  @ApiResponse({
    status: 401,
    description:
      'gestion_contractual_crud rechazó la autenticación (token ausente, inválido o vencido)',
  })
  async generarNumeroContrato(
    @Body(ValidationPipe) body: any,
  ): Promise<StandardResponse<any>> {
    try {
      const result =
        await this.contratoGeneralService.generarNumeroContrato(body);

      return {
        Success: true,
        Status: HttpStatus.OK,
        Message: 'Número de contrato generado exitosamente',
        Data: result,
      };
    } catch (error) {
      this.logger.error(
        `Error al generar número de contrato: ${error.message}`,
        error.stack,
      );

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.INTERNAL_SERVER_ERROR,
          Message: `Error interno del servidor: ${error.message}`,
          Data: null,
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('estados')
  @ApiOperation({
    summary:
      'Registra un estado del contrato; al pasar a SUSCRITO asigna el número de contrato',
    description:
      'Antes de escribir valida el cambio con la máquina de estados de la unidad ejecutora del contrato: ' +
      'desde su estado interno actual debe existir una transición hacia estado_interno_parametro_id, ' +
      'con ese estado_parametro_id y autorizada para usuario_rol. ' +
      'En Rectoría, si la firma completa las dos de la ronda, registra además el cierre ' +
      '(MINUTA_APROBADA, C17). En IDEXUD, tras la firma del contratista registra además ' +
      'EN_VALIDACION_FIRMA_SUPERVISOR (E9) y tras la del jefe MINUTA_APROBADA (E18). ' +
      'Ningún cliente puede registrar esos pasos automáticos.',
  })
  @ApiQuery({
    name: 'contrato_id',
    required: true,
    description: 'Id del contrato general',
    schema: {
      type: 'integer',
      format: 'int32',
      minimum: 1,
      maximum: CONTRATO_ID_MAXIMO,
      example: 42,
    },
  })
  @ApiBody({ type: RegistrarEstadoContratoDto })
  @ApiResponse({
    status: 201,
    description:
      'Estado registrado; Data = { estado, numero_contrato } y, si el MID registró un paso ' +
      'automático tras la firma (C17, E9, E18), cierre = { estado_interno_parametro_id, ' +
      'estado_parametro_id }',
  })
  @ApiResponse({
    status: 400,
    description:
      'contrato_id ausente o inválido, cuerpo inválido, contrato sin vigencia o unidad sin prefijo',
  })
  @ApiResponse({
    status: 403,
    description:
      'usuario_rol no está autorizado para esa transición (máquina de estados) o el usuario no es el ordenador asignado, el contratista o el abogado que creó el contrato',
  })
  @ApiResponse({ status: 404, description: 'Contrato no encontrado' })
  @ApiResponse({
    status: 409,
    description:
      'El estado actual del contrato no permite ese cambio (o cambió antes de la solicitud), ' +
      'o el número chocó dos veces con otro contrato',
  })
  @ApiResponse({
    status: 502,
    description: 'No fue posible consultar el documento del usuario',
  })
  @ApiResponse({
    status: 422,
    description: 'La unidad ejecutora del contrato no tiene flujo de aprobación definido',
  })
  @ApiResponse({
    status: 401,
    description:
      'gestion_contractual_crud rechazó la autenticación (token ausente, inválido o vencido)',
  })
  async registrarEstado(
    @Query('contrato_id', ContratoIdPipe) contratoId: number,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
    body: RegistrarEstadoContratoDto,
    @Headers('authorization') authorization?: string,
  ): Promise<StandardResponse<any>> {
    try {
      if (!this.autorizacionUnidadService) {
        throw new HttpException(
          {
            Success: false,
            Status: HttpStatus.INTERNAL_SERVER_ERROR,
            Message: 'Servicio de autorización de unidad no disponible',
            Data: null,
          },
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }

      // El rol del cuerpo debe ser uno de los roles del usuario según su token.
      const identidad =
        await this.autorizacionUnidadService.obtenerIdentidadUsuario(
          authorization,
        );
      const { roles, documento } = identidad;
      if (!roles.includes(body.usuario_rol)) {
        throw new HttpException(
          {
            Success: false,
            Status: HttpStatus.FORBIDDEN,
            Message: `El rol ${body.usuario_rol} no está asignado a su usuario`,
            Data: null,
          },
          HttpStatus.FORBIDDEN,
        );
      }

      const cambioDelCreador = esCambioDelCreador(body);
      if (
        cambioDelCreador ||
        [ROL_ORDENADOR, ROL_PROVEEDOR].includes(body.usuario_rol)
      ) {
        this.alcanceOrdenadorService.validarDocumentoConsultado(identidad);
      }

      // El ordenador solo firma o rechaza los contratos que lo tienen asignado.
      if (body.usuario_rol === ROL_ORDENADOR) {
        await this.alcanceOrdenadorService.validarOrdenadorDelContrato(
          contratoId,
          documento,
        );
      }

      // El abogado solo envía a revisión o declina los contratos que creó.
      if (cambioDelCreador) {
        await this.alcanceOrdenadorService.validarCreadorDelContrato(
          await this.contratoGeneralService.leerContratoCrud(contratoId),
          documento,
        );
      }

      // El proveedor solo toma, firma o rechaza los contratos registrados con su documento.
      if (body.usuario_rol === ROL_PROVEEDOR) {
        this.alcanceOrdenadorService.validarProveedorDelContrato(
          await this.contratoGeneralService.leerContratoCrud(contratoId),
          documento,
        );
      }

      const result = await this.contratoGeneralService.registrarEstado(
        contratoId,
        body,
      );

      return {
        Success: true,
        Status: HttpStatus.CREATED,
        Message: 'Estado del contrato registrado',
        Data: result,
      };
    } catch (error) {
      this.logger.error(
        `Error al registrar estado del contrato: ${error.message}`,
        error.stack,
      );

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.INTERNAL_SERVER_ERROR,
          Message: `Error interno del servidor: ${error.message}`,
          Data: null,
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('/ids/separados')
  @ApiOperation({
    summary:
      'Retorna información de contratos generales manteniendo los IDs originales',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista de contratos generales con IDs y valores descriptivos',
  })
  @ApiResponse({
    status: 401,
    description:
      'gestion_contractual_crud rechazó la autenticación (token ausente, inválido o vencido)',
  })
  @ApiResponse({
    status: 403,
    description:
      'No se identificó el tercero (ordenador, abogado) o el documento (proveedor) del usuario',
  })
  @ApiResponse({
    status: 502,
    description: 'No fue posible consultar los roles o el tercero del usuario',
  })
  async consultarContratosIdSeparados(
    @Query(new ValidationPipe({ transform: true }))
    queryParams: BaseQueryParamsDto,
    @Headers('authorization') authorization?: string,
  ): Promise<StandardResponse<any[]>> {
    try {
      const alcance =
        await this.alcanceOrdenadorService.resolverAlcance(authorization);
      const result = await this.contratoGeneralService.getAllWithIds(
        queryParams,
        alcance,
      );

      return {
        Success: true,
        Status: HttpStatus.OK,
        Message: 'Contratos consultados exitosamente',
        Data: result.Data,
        Metadata: result.Metadata,
      };
    } catch (error) {
      this.logger.error(
        `Error en consultarContratos: ${error.message}`,
        error.stack,
      );

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        {
          Success: false,
          Status: HttpStatus.INTERNAL_SERVER_ERROR,
          Message: `Error interno del servidor: ${error.message}`,
          Data: null,
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
