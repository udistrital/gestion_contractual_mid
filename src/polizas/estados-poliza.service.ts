import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { environment } from 'src/environments/environment';
import {
  AutorizacionUnidadService,
  PermisosUnidadUsuario,
} from '../contrato-general/autorizacion-unidad.service';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import {
  ErrorServicio,
  validarRespuesta,
} from '../services/respuesta-servicio';
import { RespuestaServicio } from '../services/servicio-http.base';
import { aCuerpoCrud, aFormaConsumidores } from '../utils/query-crud.utils';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';
import {
  codigoEstadoPoliza,
  IdsEstadoPoliza,
  leerIdsEstadoPoliza,
  leerTipoDocumentoActaPoliza,
} from './configuracion-estados-poliza';
import {
  DocumentoActaPolizaDto,
  MAXIMO_USUARIO_ROL,
  RegistrarEstadoPolizaDto,
} from './dto/registrar-estado-poliza.dto';
import {
  accionesPermitidasPoliza,
  CodigoEstadoPoliza,
  ESTADOS_POLIZA_SIN_EDICION,
  EVENTOS_POLIZA,
  rolesQueRegistran,
  tieneFlujoPoliza,
  TransicionPoliza,
  validarEventoPoliza,
} from './maquina-estados-poliza';

const ENTIDAD_TIPO_POLIZA = 'poliza';

/** Estado del contrato desde el que se registra la póliza (Rectoría termina la minuta ahí). */
const ESTADO_CONTRATO_PARA_POLIZA =
  environment.ESTADOS_INTERNOS.MINUTA_APROBADA;

/** Usuario que ejecuta la operación, ya validado contra su token. */
interface Actor {
  usuario_id: number;
  usuario_rol: string;
}

/** Póliza con el contrato y el estado que deciden las validaciones. */
interface ContextoPoliza {
  poliza: any;
  contratoId: number;
  unidad: number;
  ids: IdsEstadoPoliza;
  historial: any[];
  actual: CodigoEstadoPoliza | null;
}

export interface CuerpoRespuestaPoliza {
  Success: boolean;
  Status: number;
  Message: string;
  Data: any;
}

/**
 * Flujo del acta de aprobación de póliza (#447, primera parte, solo Rectoría).
 *
 * Valida token, rol, unidad y estado antes de escribir en gestion_contractual_crud, y
 * ordena las escrituras para que una falla no deje la póliza en un estado que no
 * corresponde (ver `crearPoliza` y `enviarAJefe`).
 */
@Injectable()
export class EstadosPolizaService {
  private readonly logger = new Logger(EstadosPolizaService.name);

  constructor(
    private readonly crud: GestionContractualCrudService,
    private readonly autorizacion: AutorizacionUnidadService,
    private readonly config: ConfigService,
  ) {}

  // ---------------------------------------------------------------- POST /polizas

  /**
   * Crea la póliza y registra REGISTRADA. Si el estado no se registra, desactiva la póliza
   * (borrado lógico) y responde el error: una póliza sin estado quedaría fuera del flujo.
   */
  async crearPoliza(
    body: any,
    authorization?: string,
  ): Promise<CuerpoRespuestaPoliza> {
    const ids = leerIdsEstadoPoliza(this.config);
    const actor = this.leerActor(body, { exigirUsuarioId: true });
    const contratoId = this.leerContratoId(body?.contrato_general_id);
    const permisos = await this.permisosDelActor(authorization, actor);

    const contrato = await this.leerContrato(contratoId);
    const unidad = Number(contrato.unidad_ejecutora_id);
    this.validarUnidad(unidad, permisos);
    this.validarEvento(
      unidad,
      null,
      EVENTOS_POLIZA.REGISTRAR,
      actor.usuario_rol,
    );
    await this.validarContratoParaPoliza(contratoId);

    const creada = await this.llamarCrud(
      'crear la póliza',
      () =>
        this.crud.post(
          RECURSOS_CRUD.poliza,
          aCuerpoCrud({ ...body, activo: true }),
        ),
      [HttpStatus.BAD_REQUEST],
    );
    const poliza = creada?.Data;
    if (!poliza?.id) {
      throw this.errorServicioExterno(
        'gestion_contractual_crud no devolvió el id de la póliza creada',
      );
    }

    let estado: any;
    try {
      estado = await this.escribirEstado(poliza.id, ids.REGISTRADA, actor);
    } catch {
      const desactivada = await this.desactivarSinFallar(
        RECURSOS_CRUD.poliza,
        poliza.id,
      );
      this.logger.error(
        `No se registró REGISTRADA para la póliza ${poliza.id}; ` +
          (desactivada
            ? 'se desactivó la póliza'
            : 'NO se pudo desactivar la póliza'),
      );
      throw this.errorServicioExterno(
        desactivada
          ? 'No se pudo registrar el estado de la póliza; la póliza se desactivó y no quedó registrada'
          : `No se pudo registrar el estado de la póliza y tampoco desactivarla: la póliza ${poliza.id} quedó activa sin estado`,
        { poliza_id: poliza.id, poliza_desactivada: desactivada },
      );
    }

    return {
      Success: true,
      Status: HttpStatus.CREATED,
      Message: 'Póliza registrada',
      Data: {
        ...aFormaConsumidores(poliza),
        estado: this.aEstado(estado, ids),
      },
    };
  }

  // ------------------------------------------------------------ PUT /polizas/{id}

  /** Actualiza la póliza si no está en revisión. Las pólizas sin estado se pueden editar. */
  async actualizarPoliza(
    id: number,
    body: any,
    authorization?: string,
  ): Promise<CuerpoRespuestaPoliza> {
    const ids = leerIdsEstadoPoliza(this.config);
    const actor = this.leerActor(body, { exigirUsuarioId: false });
    const permisos = await this.permisosDelActor(authorization, actor);
    const contexto = await this.leerContexto(id, ids);

    if (
      body?.contrato_general_id !== undefined &&
      Number(body.contrato_general_id?.id ?? body.contrato_general_id) !==
        contexto.contratoId
    ) {
      throw this.solicitudInvalida(
        'No se puede cambiar el contrato de la póliza',
      );
    }

    this.validarUnidad(contexto.unidad, permisos);
    if (!rolesQueRegistran(contexto.unidad).includes(actor.usuario_rol)) {
      throw this.prohibido(
        `El rol ${actor.usuario_rol} no puede editar pólizas de esta unidad ejecutora`,
      );
    }
    if (ESTADOS_POLIZA_SIN_EDICION.includes(contexto.actual)) {
      throw this.conflicto(
        `La póliza está en ${contexto.actual} y no se puede editar hasta que la devuelvan`,
      );
    }

    const actualizada = await this.llamarCrud(
      'actualizar la póliza',
      () =>
        this.crud.put(
          `${RECURSOS_CRUD.poliza}/${id}`,
          aCuerpoCrud({ ...body, contrato_general_id: contexto.contratoId }),
        ),
      [HttpStatus.BAD_REQUEST, HttpStatus.NOT_FOUND],
    );
    return {
      Success: true,
      Status: HttpStatus.OK,
      Message: 'Póliza actualizada',
      Data:
        actualizada?.Data && typeof actualizada.Data === 'object'
          ? aFormaConsumidores(actualizada.Data)
          : (actualizada?.Data ?? null),
    };
  }

  // ------------------------------------------------------- POST /polizas/estados

  async registrarEvento(
    polizaId: number,
    cambio: RegistrarEstadoPolizaDto,
    authorization?: string,
  ): Promise<CuerpoRespuestaPoliza> {
    const ids = leerIdsEstadoPoliza(this.config);
    const tipoActa =
      cambio.evento === EVENTOS_POLIZA.ENVIAR_A_JEFE
        ? leerTipoDocumentoActaPoliza(this.config)
        : null;
    const actor: Actor = {
      usuario_id: cambio.usuario_id,
      usuario_rol: cambio.usuario_rol,
    };
    const permisos = await this.permisosDelActor(authorization, actor);
    const contexto = await this.leerContexto(polizaId, ids);

    this.validarUnidad(contexto.unidad, permisos);
    const transicion = this.validarEvento(
      contexto.unidad,
      contexto.actual,
      cambio.evento,
      actor.usuario_rol,
    );

    const data =
      transicion.evento === EVENTOS_POLIZA.ENVIAR_A_JEFE
        ? await this.enviarAJefe(
            contexto,
            transicion,
            actor,
            cambio.documento,
            tipoActa,
            cambio.motivo,
          )
        : {
            estado: this.aEstado(
              await this.escribirEstado(
                polizaId,
                ids[transicion.destino],
                actor,
                cambio.motivo,
              ),
              ids,
            ),
          };

    return {
      Success: true,
      Status: HttpStatus.CREATED,
      Message: `Póliza en ${transicion.destino}`,
      Data: { poliza_id: polizaId, evento: transicion.evento, ...data },
    };
  }

  /**
   * Orden de escrituras al enviar al jefe:
   * 1. Registra el acta nueva (activa). Si falla, no se escribió nada.
   * 2. Registra EN_REVISION_JEFE. Si falla, desactiva el acta nueva: la póliza sigue en su
   *    estado y con sus actas anteriores.
   * 3. Desactiva las actas anteriores. Si falla, la póliza ya está en revisión con el acta
   *    nueva (la más reciente): se informa éxito con las actas que siguen activas, y el
   *    siguiente envío las desactiva porque desactiva todas las anteriores.
   * Así la póliza nunca queda en revisión sin acta.
   */
  private async enviarAJefe(
    contexto: ContextoPoliza,
    transicion: TransicionPoliza,
    actor: Actor,
    documento: DocumentoActaPolizaDto,
    tipoActa: number,
    motivo?: string,
  ) {
    const polizaId = Number(contexto.poliza.id);
    const anteriores = await this.leerActasActivas(polizaId, tipoActa);

    const registrada = await this.llamarCrud(
      'registrar el acta de la póliza',
      () =>
        this.crud.post(RECURSOS_CRUD.documentoContrato, {
          entidad_tipo: ENTIDAD_TIPO_POLIZA,
          entidad_id: polizaId,
          tipo_documento_id: tipoActa,
          documento_id: documento.documento_id,
          documento_enlace: documento.documento_enlace,
          usuario_id: actor.usuario_id,
          usuario_rol: actor.usuario_rol,
          activo: true,
        }),
    );
    const acta = registrada?.Data;
    if (!acta?.id) {
      throw this.errorServicioExterno(
        'gestion_contractual_crud no devolvió el id del acta registrada',
      );
    }

    let estado: any;
    try {
      estado = await this.escribirEstado(
        polizaId,
        contexto.ids[transicion.destino],
        actor,
        motivo,
      );
    } catch {
      const desactivada = await this.desactivarSinFallar(
        RECURSOS_CRUD.documentoContrato,
        acta.id,
      );
      throw this.errorServicioExterno(
        'No se pudo enviar la póliza al jefe; la póliza no cambió de estado' +
          (desactivada ? '' : ` y el acta ${acta.id} quedó activa`),
        {
          poliza_id: polizaId,
          acta_id: acta.id,
          acta_desactivada: desactivada,
        },
      );
    }

    const desactivadas: number[] = [];
    const sinDesactivar: number[] = [];
    for (const anterior of anteriores.filter((a) => a.id !== acta.id)) {
      const ok = await this.desactivarSinFallar(
        RECURSOS_CRUD.documentoContrato,
        anterior.id,
      );
      (ok ? desactivadas : sinDesactivar).push(anterior.id);
    }
    if (sinDesactivar.length > 0) {
      this.logger.warn(
        `Póliza ${polizaId} en EN_REVISION_JEFE; actas anteriores aún activas: ${sinDesactivar.join(', ')}`,
      );
    }

    return {
      estado: this.aEstado(estado, contexto.ids),
      acta,
      actas_desactivadas: desactivadas,
      actas_sin_desactivar: sinDesactivar,
    };
  }

  // -------------------------------------------------------- GET /polizas/estados

  /** Estado actual, historial (del más antiguo al actual) y acciones del usuario. */
  async consultarEstados(
    polizaId: number,
    authorization?: string,
  ): Promise<CuerpoRespuestaPoliza> {
    const ids = leerIdsEstadoPoliza(this.config);
    const permisos = await this.permisosSiLosTiene(authorization);
    const contexto = await this.leerContexto(polizaId, ids);

    const acciones =
      permisos && permisos.autoriza(contexto.unidad)
        ? accionesPermitidasPoliza(
            contexto.unidad,
            contexto.actual,
            permisos.roles,
          )
        : [];
    const historial = contexto.historial.map((e) => this.aEstado(e, ids));

    return {
      Success: true,
      Status: HttpStatus.OK,
      Message: 'Estados de la póliza',
      Data: {
        poliza_id: polizaId,
        contrato_general_id: contexto.contratoId,
        unidad_ejecutora_id: contexto.unidad,
        estado: historial.length > 0 ? historial[historial.length - 1] : null,
        historial,
        acciones: acciones.map((t) => ({
          evento: t.evento,
          actividad: t.actividad,
          destino: t.destino,
          roles: t.roles.filter((rol) => permisos.roles.includes(rol)),
          requiere_motivo: !!t.requiereMotivo,
          requiere_documento: !!t.requiereDocumento,
        })),
      },
    };
  }

  // ------------------------------------------------------------- validaciones

  private leerActor(
    body: any,
    { exigirUsuarioId }: { exigirUsuarioId: boolean },
  ): Actor {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw this.solicitudInvalida('El cuerpo debe ser un objeto JSON');
    }
    const rol = body.usuario_rol;
    if (
      typeof rol !== 'string' ||
      !rol.trim() ||
      rol.length > MAXIMO_USUARIO_ROL
    ) {
      throw this.solicitudInvalida(
        `usuario_rol es obligatorio (texto de máximo ${MAXIMO_USUARIO_ROL} caracteres)`,
      );
    }
    const usuarioId = body.usuario_id;
    const usuarioValido = Number.isInteger(usuarioId) && usuarioId > 0;
    if ((exigirUsuarioId || usuarioId !== undefined) && !usuarioValido) {
      throw this.solicitudInvalida(
        'usuario_id es obligatorio y debe ser un entero positivo',
      );
    }
    return { usuario_id: usuarioId, usuario_rol: rol.trim() };
  }

  private leerContratoId(valor: any): number {
    const id = Number(valor?.id ?? valor);
    if (!Number.isInteger(id) || id <= 0) {
      throw this.solicitudInvalida(
        'contrato_general_id es obligatorio y debe ser un entero positivo',
      );
    }
    return id;
  }

  /** Valida el token (401) y que el rol enviado sea uno de los del usuario (403). */
  private async permisosDelActor(
    authorization: string | undefined,
    actor: Actor,
  ): Promise<PermisosUnidadUsuario> {
    const permisos =
      await this.autorizacion.obtenerPermisosUnidad(authorization);
    if (!permisos.roles.includes(actor.usuario_rol)) {
      throw this.prohibido(
        `El rol ${actor.usuario_rol} no está entre los roles de su usuario`,
      );
    }
    return permisos;
  }

  /** Para la consulta: un usuario sin unidad autorizada solo ve el estado, sin acciones. */
  private async permisosSiLosTiene(
    authorization?: string,
  ): Promise<PermisosUnidadUsuario | null> {
    try {
      return await this.autorizacion.obtenerPermisosUnidad(authorization);
    } catch (error) {
      if (
        error instanceof HttpException &&
        error.getStatus() === HttpStatus.FORBIDDEN
      ) {
        return null;
      }
      throw error;
    }
  }

  /** 422 si la unidad no tiene el flujo; 403 si el usuario no opera en ella. */
  private validarUnidad(unidad: number, permisos: PermisosUnidadUsuario): void {
    if (!tieneFlujoPoliza(unidad)) {
      throw this.noProcesable(
        `La unidad ejecutora ${unidad} no tiene definido el flujo del acta de aprobación de póliza`,
      );
    }
    if (!permisos.autoriza(unidad)) {
      throw this.prohibido(
        'No tiene permisos para operar pólizas en la unidad ejecutora del contrato',
      );
    }
  }

  private validarEvento(
    unidad: number,
    actual: CodigoEstadoPoliza | null,
    evento: string,
    rol: string,
  ): TransicionPoliza {
    const validacion = validarEventoPoliza(unidad, actual, evento, rol);
    // Sin strictNullChecks, `in` es lo que estrecha la unión.
    if (!('motivo' in validacion)) return validacion.transicion;

    this.logger.warn(
      `Evento de póliza rechazado (${validacion.motivo}): unidad ${unidad}, ` +
        `actual ${actual}, evento ${evento}, rol ${rol}`,
    );
    if (validacion.motivo === 'unidad') {
      throw this.noProcesable(
        `La unidad ejecutora ${unidad} no tiene definido el flujo del acta de aprobación de póliza`,
      );
    }
    if (validacion.motivo === 'rol') {
      throw this.prohibido(
        `El rol ${rol} no puede ejecutar ${evento} sobre la póliza`,
      );
    }
    throw this.conflicto(
      `La póliza está en ${actual ?? 'sin estado'} y no permite ${evento}. ` +
        'Actualice la consulta e intente de nuevo',
    );
  }

  /** 422 si el contrato no está en MINUTA_APROBADA (6817). */
  private async validarContratoParaPoliza(contratoId: number): Promise<void> {
    const data = await this.llamarCrud('consultar el estado del contrato', () =>
      this.crud.get(RECURSOS_CRUD.estadoContrato, {
        params: {
          query: `contrato_general_id.id:${contratoId},actual:true,activo:true`,
          sortby: 'fecha_creacion,id',
          order: 'desc',
          limit: 1,
        },
        reintentos: true,
      }),
    );
    const estado = this.filas(data).find((e) => e?.estado_interno_parametro_id);
    const actual = estado ? Number(estado.estado_interno_parametro_id) : null;
    if (actual !== ESTADO_CONTRATO_PARA_POLIZA) {
      throw this.noProcesable(
        `El contrato ${contratoId} debe estar en MINUTA_APROBADA (${ESTADO_CONTRATO_PARA_POLIZA}) ` +
          `para registrar la póliza; está en ${actual ?? 'sin estado'}`,
      );
    }
  }

  // ------------------------------------------------------------------ lecturas

  private async leerContexto(
    polizaId: number,
    ids: IdsEstadoPoliza,
  ): Promise<ContextoPoliza> {
    const poliza = await this.leerPoliza(polizaId);
    const contratoId = Number(
      poliza.contrato_general_id?.id ?? poliza.contrato_general_id,
    );
    const contrato = await this.leerContrato(contratoId);
    const historial = await this.leerHistorial(polizaId);
    const ultimo = historial[historial.length - 1];
    const actual = ultimo
      ? codigoEstadoPoliza(ids, Number(ultimo.estado_parametro_id))
      : null;
    if (ultimo && actual === null) {
      // Un estado que no es de este flujo (p. ej. ids cambiados en la configuración).
      throw this.errorServicioExterno(
        `La póliza ${polizaId} tiene el estado ${ultimo.estado_parametro_id}, que no corresponde ` +
          'a los ids configurados en POLIZA_ESTADO_*_ID',
        null,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return {
      poliza,
      contratoId,
      unidad: Number(contrato.unidad_ejecutora_id),
      ids,
      historial,
      actual,
    };
  }

  private async leerPoliza(id: number): Promise<any> {
    const data = await this.llamarCrud(
      'consultar la póliza',
      () =>
        this.crud.get(`${RECURSOS_CRUD.poliza}/${id}`, { reintentos: true }),
      [HttpStatus.NOT_FOUND],
    ).catch((error) => {
      if (
        error instanceof HttpException &&
        error.getStatus() === HttpStatus.NOT_FOUND
      ) {
        throw this.noEncontrada(`No se encontró la póliza ${id}`);
      }
      throw error;
    });
    const poliza = data?.Data;
    if (!poliza?.id || poliza.activo === false) {
      throw this.noEncontrada(`No se encontró la póliza ${id}`);
    }
    return poliza;
  }

  private async leerContrato(id: number): Promise<any> {
    const data = await this.llamarCrud(
      'consultar el contrato',
      () =>
        this.crud.get(`${RECURSOS_CRUD.contratoGeneral}/${id}`, {
          reintentos: true,
        }),
      [HttpStatus.NOT_FOUND],
    ).catch((error) => {
      if (
        error instanceof HttpException &&
        error.getStatus() === HttpStatus.NOT_FOUND
      ) {
        throw this.noEncontrada(`No se encontró el contrato ${id}`);
      }
      throw error;
    });
    if (!data?.Data?.id) {
      throw this.noEncontrada(`No se encontró el contrato ${id}`);
    }
    return data.Data;
  }

  /** Estados activos de la póliza, del más antiguo al más reciente (el actual al final). */
  private async leerHistorial(polizaId: number): Promise<any[]> {
    const data = await this.llamarCrud(
      'consultar los estados de la póliza',
      () =>
        this.crud.get(RECURSOS_CRUD.estadoPoliza, {
          params: {
            query: `poliza_id.id:${polizaId},activo:true`,
            sortby: 'fecha_creacion,id',
            order: 'asc',
            limit: 0,
          },
          reintentos: true,
        }),
    );
    return this.filas(data).filter((e) => e?.estado_parametro_id);
  }

  private async leerActasActivas(
    polizaId: number,
    tipoActa: number,
  ): Promise<any[]> {
    const data = await this.llamarCrud('consultar las actas de la póliza', () =>
      this.crud.get(RECURSOS_CRUD.documentoContrato, {
        params: {
          query:
            `entidad_tipo:${ENTIDAD_TIPO_POLIZA},entidad_id:${polizaId},` +
            `tipo_documento_id:${tipoActa},activo:true`,
          limit: 0,
        },
        reintentos: true,
      }),
    );
    return this.filas(data);
  }

  // ---------------------------------------------------------------- escrituras

  private async escribirEstado(
    polizaId: number,
    estadoParametroId: number,
    actor: Actor,
    motivo?: string,
  ): Promise<any> {
    const data = await this.llamarCrud('registrar el estado de la póliza', () =>
      this.crud.post(RECURSOS_CRUD.estadoPoliza, {
        poliza_id: { id: polizaId },
        estado_parametro_id: estadoParametroId,
        usuario_id: actor.usuario_id,
        usuario_rol: actor.usuario_rol,
        ...(motivo !== undefined && { motivo }),
        activo: true,
      }),
    );
    if (!data?.Data?.id) {
      throw this.errorServicioExterno(
        'gestion_contractual_crud no devolvió el estado registrado',
      );
    }
    return data.Data;
  }

  /** Borrado lógico (DELETE del CRUD) que no lanza: devuelve si se pudo. */
  private async desactivarSinFallar(
    recurso: string,
    id: number,
  ): Promise<boolean> {
    try {
      validarRespuesta(await this.crud.delete(`${recurso}/${id}`));
      return true;
    } catch (error) {
      this.logger.error(
        `No se pudo desactivar ${recurso}/${id}: ${(error as Error)?.message ?? error}`,
      );
      return false;
    }
  }

  /**
   * Llama a gestion_contractual_crud. Los rechazos HTTP en `propagar` se devuelven con su
   * status y su cuerpo; cualquier otra falla (sin respuesta, 5xx, otro 4xx) es un 502.
   */
  private async llamarCrud<T = any>(
    operacion: string,
    peticion: () => Promise<RespuestaServicio<T>>,
    propagar: number[] = [],
  ): Promise<T> {
    try {
      return validarRespuesta(await peticion());
    } catch (error) {
      if (
        error instanceof ErrorServicio &&
        error.respondio &&
        propagar.includes(error.status)
      ) {
        throw new HttpException(error.data, error.status);
      }
      const status =
        error instanceof ErrorServicio ? error.status : 'sin status';
      this.logger.error(
        `Falla de gestion_contractual_crud al ${operacion} (status ${status}): ${(error as Error)?.message ?? error}`,
      );
      throw this.errorServicioExterno(
        `No se pudo ${operacion} en gestion_contractual_crud`,
      );
    }
  }

  // ---------------------------------------------------------------- respuestas

  private aEstado(registro: any, ids: IdsEstadoPoliza) {
    const estadoParametroId = Number(registro.estado_parametro_id);
    return {
      id: registro.id,
      estado_parametro_id: estadoParametroId,
      codigo: codigoEstadoPoliza(ids, estadoParametroId),
      motivo: registro.motivo ?? null,
      usuario_id: registro.usuario_id ?? null,
      usuario_rol: registro.usuario_rol ?? null,
      fecha_creacion: registro.fecha_creacion ?? null,
    };
  }

  /** Filas de una consulta del CRUD (descarta el `[{}]` que devuelve sin resultados). */
  private filas(data: any): any[] {
    return Array.isArray(data?.Data)
      ? data.Data.filter((fila: any) => fila && fila.id)
      : [];
  }

  private error(
    status: number,
    mensaje: string,
    data: any = null,
  ): HttpException {
    return new HttpException(
      { Success: false, Status: status, Message: mensaje, Data: data },
      status,
    );
  }

  private solicitudInvalida(mensaje: string) {
    return this.error(HttpStatus.BAD_REQUEST, mensaje);
  }

  private prohibido(mensaje: string) {
    return this.error(HttpStatus.FORBIDDEN, mensaje);
  }

  private noEncontrada(mensaje: string) {
    return this.error(HttpStatus.NOT_FOUND, mensaje);
  }

  private conflicto(mensaje: string) {
    return this.error(HttpStatus.CONFLICT, mensaje);
  }

  private noProcesable(mensaje: string) {
    return this.error(HttpStatus.UNPROCESSABLE_ENTITY, mensaje);
  }

  private errorServicioExterno(
    mensaje: string,
    data: any = null,
    status: number = HttpStatus.BAD_GATEWAY,
  ) {
    return this.error(status, mensaje, data);
  }
}
