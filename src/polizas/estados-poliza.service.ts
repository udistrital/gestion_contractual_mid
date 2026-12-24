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
  esNoAutorizado,
  NoAutorizadoException,
  validarRespuesta,
} from '../services/respuesta-servicio';
import { RespuestaServicio } from '../services/servicio-http.base';
import { aCuerpoCrud, aFormaConsumidores } from '../utils/query-crud.utils';
import { RECURSOS_CRUD } from '../utils/recursos-crud.constants';
import { SupervisorPrincipalService } from './supervisor-principal.service';
import {
  codigoEstadoPoliza,
  exigirRolSupervisorPoliza,
  IdsEstadoPoliza,
  leerIdsEstadoPoliza,
  leerRolSupervisorPoliza,
  leerTipoDocumentoActaPoliza,
} from './configuracion-estados-poliza';
import {
  DocumentoActaPolizaDto,
  MAXIMO_USUARIO_ROL,
  RegistrarEstadoPolizaDto,
} from './dto/registrar-estado-poliza.dto';
import {
  accionesPermitidasPoliza,
  ActorPoliza,
  CodigoEstadoPoliza,
  esRolFijo,
  rolDelActor,
  ESTADOS_AMPAROS_EDITABLES,
  ESTADOS_POLIZA_EDITABLES,
  EVENTOS_POLIZA,
  ROLES_REGISTRO_POLIZA,
  tieneFlujoPoliza,
  TransicionPoliza,
  transicionesDesde,
  validarEventoPoliza,
} from './maquina-estados-poliza';

const ENTIDAD_TIPO_POLIZA = 'poliza';

/**
 * Id de la póliza en un amparo: número, texto o `{ id }` (forma del CRUD). `null` si no
 * tiene póliza o el valor no es un id válido (el CRUD responde por los valores inválidos).
 */
export function idDePoliza(valor: unknown): number | null {
  const id = Number(
    valor !== null && typeof valor === 'object' ? (valor as any).id : valor,
  );
  return valor !== null && valor !== undefined && Number.isInteger(id) && id > 0
    ? id
    : null;
}

/** Estado del contrato desde el que se registra la póliza (Rectoría termina la minuta ahí). */
const ESTADO_CONTRATO_PARA_POLIZA =
  environment.ESTADOS_INTERNOS.MINUTA_APROBADA;

/** Usuario que ejecuta la operación, ya validado contra su token. */
interface Actor {
  usuario_id: number;
  usuario_rol: string;
}

interface PolizaYContrato {
  poliza: any;
  contratoId: number;
  unidad: number;
}

interface EstadoActualPoliza {
  /** Estados activos, del más antiguo al más reciente. */
  historial: any[];
  actual: CodigoEstadoPoliza | null;
  /**
   * true si la póliza no tiene estados y se toma como POR_REGISTRAR_ACTA (póliza anterior
   * al flujo, de Rectoría, con el contrato en MINUTA_APROBADA).
   */
  inferido: boolean;
}

export interface CuerpoRespuestaPoliza {
  Success: boolean;
  Status: number;
  Message: string;
  Data: any;
}

/**
 * Flujo del acta de aprobación de póliza (#447, solo Rectoría).
 *
 * Valida token, rol, unidad y estado antes de escribir en gestion_contractual_crud, y
 * ordena las escrituras para que una falla no deje la póliza en un estado que no
 * corresponde (ver `crearPoliza` y `ejecutar`). IDEXUD no tiene el flujo: sus pólizas se
 * registran y editan sin estados.
 */
@Injectable()
export class EstadosPolizaService {
  private readonly logger = new Logger(EstadosPolizaService.name);

  constructor(
    private readonly crud: GestionContractualCrudService,
    private readonly autorizacion: AutorizacionUnidadService,
    private readonly config: ConfigService,
    private readonly supervisorPrincipal: SupervisorPrincipalService,
  ) {}

  // ---------------------------------------------------------------- POST /polizas

  /**
   * Crea la póliza. En Rectoría exige el contrato en MINUTA_APROBADA y registra
   * POR_REGISTRAR_ACTA; si el estado no se registra, desactiva la póliza (borrado lógico) y
   * responde el error. En IDEXUD solo crea la póliza.
   */
  async crearPoliza(
    body: any,
    authorization?: string,
  ): Promise<CuerpoRespuestaPoliza> {
    const actor = this.leerActor(body, { exigirUsuarioId: true });
    const contratoId = this.leerContratoId(body?.contrato_general_id);
    const permisos = await this.permisosDe(authorization, actor);

    const contrato = await this.leerContrato(contratoId);
    const unidad = Number(contrato.unidad_ejecutora_id);
    this.validarRegistroEnUnidad(unidad, permisos, actor);

    if (!tieneFlujoPoliza(unidad)) {
      const poliza = await this.crearEnCrud(body);
      return this.respuestaCreada(poliza, null);
    }

    const ids = leerIdsEstadoPoliza(this.config);
    this.validarEvento(
      unidad,
      null,
      EVENTOS_POLIZA.REGISTRAR,
      actor.usuario_rol,
    );
    await this.validarContratoParaPoliza(contratoId);

    const poliza = await this.crearEnCrud(body);
    let estado: any;
    try {
      estado = await this.escribirEstado(
        poliza.id,
        ids.POR_REGISTRAR_ACTA,
        actor,
      );
    } catch (error) {
      const desactivada = await this.desactivarSinFallar(
        RECURSOS_CRUD.poliza,
        poliza.id,
      );
      this.logger.error(
        `No se registró POR_REGISTRAR_ACTA para la póliza ${poliza.id}; ` +
          (desactivada
            ? 'se desactivó la póliza'
            : 'NO se pudo desactivar la póliza'),
      );
      const data = { poliza_id: poliza.id, poliza_desactivada: desactivada };
      if (esNoAutorizado(error)) {
        throw this.noAutorizado(
          desactivada
            ? 'la póliza se desactivó y no quedó registrada'
            : `la póliza ${poliza.id} quedó activa sin estado`,
          data,
        );
      }
      throw this.errorServicioExterno(
        desactivada
          ? 'No se pudo registrar el estado de la póliza; la póliza se desactivó y no quedó registrada'
          : `No se pudo registrar el estado de la póliza y tampoco desactivarla: la póliza ${poliza.id} quedó activa sin estado`,
        data,
      );
    }
    return this.respuestaCreada(poliza, this.aEstado(estado, ids));
  }

  // ------------------------------------------------------------ PUT /polizas/{id}

  /**
   * Actualiza la póliza. En Rectoría solo en POR_REGISTRAR_ACTA, REGISTRADA y RECHAZADA
   * (409 en los demás); en IDEXUD, sin estados.
   */
  async actualizarPoliza(
    id: number,
    body: any,
    authorization?: string,
  ): Promise<CuerpoRespuestaPoliza> {
    const actor = this.leerActor(body, { exigirUsuarioId: false });
    const permisos = await this.permisosDe(authorization, actor);
    const pc = await this.leerPolizaYContrato(id);

    if (
      body?.contrato_general_id !== undefined &&
      Number(body.contrato_general_id?.id ?? body.contrato_general_id) !==
        pc.contratoId
    ) {
      throw this.solicitudInvalida(
        'No se puede cambiar el contrato de la póliza',
      );
    }
    this.validarRegistroEnUnidad(pc.unidad, permisos, actor);

    if (!tieneFlujoPoliza(pc.unidad)) {
      return this.respuestaActualizada(await this.putPoliza(id, body, pc));
    }

    const ids = leerIdsEstadoPoliza(this.config);
    const { actual } = await this.leerEstado(pc, ids);
    if (!ESTADOS_POLIZA_EDITABLES.includes(actual)) {
      throw this.conflicto(
        actual
          ? `La póliza está en ${actual} y solo se puede editar en ${ESTADOS_POLIZA_EDITABLES.join(', ')}`
          : `La póliza no tiene estado y su contrato no está en MINUTA_APROBADA (${ESTADO_CONTRATO_PARA_POLIZA}): no se puede editar`,
      );
    }
    if (actual === 'REGISTRADA') {
      return this.actualizarRegistrada(id, body, pc, ids, actor);
    }
    return this.respuestaActualizada(await this.putPoliza(id, body, pc), {
      acta_desactualizada: false,
    });
  }

  /**
   * Edición en REGISTRADA: el acta cargada se armó con los datos anteriores, así que la
   * póliza vuelve a POR_REGISTRAR_ACTA y el acta se desactiva. Orden de escrituras, para
   * que nunca queden datos editados con la póliza en REGISTRADA:
   * 1. Estado POR_REGISTRAR_ACTA. Si falla: 502 y nada cambió.
   * 2. PUT de la póliza. Si falla: se desactiva el estado del paso 1 (la póliza vuelve a
   *    REGISTRADA con sus datos de antes) y se responde el error; si tampoco se puede
   *    desactivar, la póliza queda en POR_REGISTRAR_ACTA sin la edición, y se informa.
   * 3. Desactiva las actas activas. Si falla, responde 200 con `actas_sin_desactivar`: la
   *    póliza ya está en POR_REGISTRAR_ACTA, no se puede enviar al jefe y el próximo
   *    registrar-acta las desactiva.
   */
  private async actualizarRegistrada(
    id: number,
    body: any,
    pc: PolizaYContrato,
    ids: IdsEstadoPoliza,
    actor: Actor,
  ): Promise<CuerpoRespuestaPoliza> {
    if (!Number.isInteger(actor.usuario_id) || actor.usuario_id <= 0) {
      throw this.solicitudInvalida(
        'usuario_id es obligatorio para editar una póliza en REGISTRADA: la edición la devuelve a POR_REGISTRAR_ACTA',
      );
    }
    const tipoActa = leerTipoDocumentoActaPoliza(this.config);
    const actas = await this.leerActasActivas(id, tipoActa);

    const estado = await this.escribirEstado(id, ids.POR_REGISTRAR_ACTA, actor);
    let actualizada: any;
    try {
      actualizada = await this.putPoliza(id, body, pc);
    } catch (error) {
      const revertido = await this.desactivarSinFallar(
        RECURSOS_CRUD.estadoPoliza,
        Number(estado.id),
      );
      if (revertido) throw error;
      const data = {
        poliza_id: id,
        estado: 'POR_REGISTRAR_ACTA',
        poliza_actualizada: false,
      };
      if (esNoAutorizado(error)) {
        throw this.noAutorizado(
          'la póliza quedó en POR_REGISTRAR_ACTA sin la edición',
          data,
        );
      }
      throw this.errorServicioExterno(
        `No se pudo actualizar la póliza y tampoco devolverla a REGISTRADA: quedó en ` +
          'POR_REGISTRAR_ACTA sin la edición. Vuelva a guardar los cambios y cargue el acta',
        data,
      );
    }

    const desactivadas: number[] = [];
    const sinDesactivar: number[] = [];
    for (const anterior of actas) {
      const ok = await this.desactivarSinFallar(
        RECURSOS_CRUD.documentoContrato,
        Number(anterior.id),
      );
      (ok ? desactivadas : sinDesactivar).push(Number(anterior.id));
    }
    return this.respuestaActualizada(
      actualizada,
      {
        acta_desactualizada: true,
        estado: this.aEstado(estado, ids),
        actas_desactivadas: desactivadas,
        actas_sin_desactivar: sinDesactivar,
      },
      'Póliza actualizada: volvió a POR_REGISTRAR_ACTA y debe cargar el acta de nuevo',
    );
  }

  private putPoliza(id: number, body: any, pc: PolizaYContrato): Promise<any> {
    return this.llamarCrud(
      'actualizar la póliza',
      () =>
        this.crud.put(
          `${RECURSOS_CRUD.poliza}/${id}`,
          aCuerpoCrud({ ...body, contrato_general_id: pc.contratoId }),
        ),
      [HttpStatus.BAD_REQUEST, HttpStatus.NOT_FOUND],
    );
  }

  private respuestaActualizada(
    actualizada: any,
    extra: Record<string, unknown> = {},
    mensaje = 'Póliza actualizada',
  ): CuerpoRespuestaPoliza {
    const poliza =
      actualizada?.Data && typeof actualizada.Data === 'object'
        ? aFormaConsumidores(actualizada.Data)
        : null;
    return {
      Success: true,
      Status: HttpStatus.OK,
      Message: mensaje,
      Data: poliza
        ? { ...poliza, ...extra }
        : Object.keys(extra).length > 0
          ? { poliza: actualizada?.Data ?? null, ...extra }
          : (actualizada?.Data ?? null),
    };
  }

  // ------------------------------------------------------- POST /polizas/estados

  async registrarEvento(
    polizaId: number,
    cambio: RegistrarEstadoPolizaDto,
    authorization?: string,
  ): Promise<CuerpoRespuestaPoliza> {
    const actor: Actor = {
      usuario_id: cambio.usuario_id,
      usuario_rol: cambio.usuario_rol,
    };
    const permisos = await this.permisosDe(authorization, actor);
    const pc = await this.leerPolizaYContrato(polizaId);
    if (!tieneFlujoPoliza(pc.unidad)) {
      throw this.unidadSinFlujo(pc.unidad);
    }

    const ids = leerIdsEstadoPoliza(this.config);
    const estado = await this.leerEstado(pc, ids);
    const candidatas = transicionesDesde(
      pc.unidad,
      estado.actual,
      cambio.evento,
    );
    // Solo las acciones del supervisor necesitan su rol. Si falta, el paso del supervisor está
    // deshabilitado y responden 403. Abogado y jefe no lo necesitan, ni siquiera al intentar
    // una acción del supervisor.
    const rolSupervisor =
      candidatas.some((t) => t.actor === 'supervisor') &&
      !esRolFijo(pc.unidad, actor.usuario_rol)
        ? exigirRolSupervisorPoliza(this.config)
        : leerRolSupervisorPoliza(this.config);

    const transicion = this.validarEvento(
      pc.unidad,
      estado.actual,
      cambio.evento,
      actor.usuario_rol,
      rolSupervisor,
    );
    await this.validarActor(transicion.actor, pc, permisos, authorization);
    const documento = this.documentoDelEvento(
      transicion,
      estado.actual,
      cambio,
    );
    const tipoActa = transicion.acta
      ? leerTipoDocumentoActaPoliza(this.config)
      : null;

    const resultado = await this.ejecutar(
      pc,
      ids,
      estado.actual,
      transicion,
      actor,
      documento,
      tipoActa,
      cambio.motivo,
    );
    const final = resultado.estados[resultado.estados.length - 1];
    return {
      Success: true,
      Status: HttpStatus.CREATED,
      Message: `Póliza en ${final.codigo}`,
      Data: {
        poliza_id: polizaId,
        evento: transicion.evento,
        estado: final,
        ...resultado,
      },
    };
  }

  /**
   * Escrituras de un evento, en este orden:
   * 1. Acta nueva (si el evento la reemplaza). Si falla, no se escribió nada.
   * 2. Estado destino. Si falla, desactiva el acta nueva: la póliza queda como estaba.
   * 3. Desactiva las actas anteriores. Si falla, se informa en `actas_sin_desactivar` y la
   *    próxima carga las desactiva (desactiva todas las anteriores a la nueva).
   * 4. Estado siguiente (ACTA_APROBADA_JEFE → EN_REVISION_SUPERVISOR). Si falla, responde
   *    502: la aprobación del jefe quedó registrada con su acta, y repetir aprobar desde
   *    ACTA_APROBADA_JEFE completa solo este paso, sin otra acta ni otro estado.
   * Así la póliza nunca queda en revisión sin acta.
   */
  private async ejecutar(
    pc: PolizaYContrato,
    ids: IdsEstadoPoliza,
    actual: CodigoEstadoPoliza | null,
    transicion: TransicionPoliza,
    actor: Actor,
    documento: DocumentoActaPolizaDto | null,
    tipoActa: number | null,
    motivo?: string,
  ) {
    const polizaId = Number(pc.poliza.id);
    const completarAprobacion =
      transicion.siguiente !== undefined && actual === transicion.destino;
    const estados: any[] = [];
    const desactivadas: number[] = [];
    const sinDesactivar: number[] = [];
    let acta: any = null;

    const actasActivas =
      tipoActa === null ? [] : await this.leerActasActivas(polizaId, tipoActa);
    if (transicion.acta === 'exigir-activa' && actasActivas.length === 0) {
      throw this.conflicto(
        'La póliza no tiene un acta activa: cárguela con registrar-acta antes de enviarla al jefe',
      );
    }

    let anteriores = actasActivas;
    if (completarAprobacion) {
      // El acta del jefe ya se registró: se conserva la más reciente.
      anteriores = actasActivas.slice(0, -1);
    } else {
      if (transicion.acta === 'reemplazar') {
        acta = await this.registrarActa(polizaId, tipoActa, documento, actor);
      }
      try {
        estados.push(
          this.aEstado(
            await this.escribirEstado(
              polizaId,
              ids[transicion.destino],
              actor,
              motivo,
            ),
            ids,
          ),
        );
      } catch (error) {
        const actaDesactivada = acta
          ? await this.desactivarSinFallar(
              RECURSOS_CRUD.documentoContrato,
              acta.id,
            )
          : null;
        const data = {
          poliza_id: polizaId,
          ...(acta && {
            acta_id: acta.id,
            acta_desactivada: actaDesactivada,
          }),
        };
        if (esNoAutorizado(error)) {
          throw this.noAutorizado(
            'la póliza no cambió de estado' +
              (actaDesactivada === false
                ? ` y el acta ${acta.id} quedó activa`
                : ''),
            data,
          );
        }
        throw this.errorServicioExterno(
          `No se pudo registrar ${transicion.destino}; la póliza no cambió de estado` +
            (actaDesactivada === false
              ? ` y el acta ${acta.id} quedó activa`
              : ''),
          data,
        );
      }
    }

    if (transicion.acta === 'reemplazar') {
      for (const anterior of anteriores.filter((a) => a.id !== acta?.id)) {
        const ok = await this.desactivarSinFallar(
          RECURSOS_CRUD.documentoContrato,
          anterior.id,
        );
        (ok ? desactivadas : sinDesactivar).push(anterior.id);
      }
      if (sinDesactivar.length > 0) {
        this.logger.warn(
          `Póliza ${polizaId}: actas anteriores aún activas: ${sinDesactivar.join(', ')}`,
        );
      }
    }

    if (transicion.siguiente) {
      try {
        estados.push(
          this.aEstado(
            await this.escribirEstado(
              polizaId,
              ids[transicion.siguiente],
              actor,
            ),
            ids,
          ),
        );
      } catch (error) {
        const data = {
          poliza_id: polizaId,
          estado: transicion.destino,
          pendiente: transicion.siguiente,
          ...(acta && { acta_id: acta.id }),
          actas_sin_desactivar: sinDesactivar,
        };
        if (esNoAutorizado(error)) {
          throw this.noAutorizado(
            `la póliza quedó en ${transicion.destino} sin ${transicion.siguiente}; ` +
              `repita ${transicion.evento} para completarlo`,
            data,
          );
        }
        throw this.errorServicioExterno(
          `La póliza quedó en ${transicion.destino}, pero no se pudo registrar ${transicion.siguiente}. ` +
            `Repita ${transicion.evento} para completarlo`,
          data,
        );
      }
    }

    return {
      estados,
      acta,
      actas_desactivadas: desactivadas,
      actas_sin_desactivar: sinDesactivar,
    };
  }

  // -------------------------------------------------------- GET /polizas/estados

  /** Estado actual, historial (del más antiguo al actual), acta vigente y acciones. */
  async consultarEstados(
    polizaId: number,
    authorization?: string,
  ): Promise<CuerpoRespuestaPoliza> {
    const permisos = await this.permisosDe(authorization);
    const pc = await this.leerPolizaYContrato(polizaId);
    const base = {
      poliza_id: polizaId,
      contrato_general_id: pc.contratoId,
      unidad_ejecutora_id: pc.unidad,
      flujo: tieneFlujoPoliza(pc.unidad),
    };
    if (!base.flujo) {
      return this.respuestaConsulta({
        ...base,
        estado: null,
        historial: [],
        acta: null,
        acciones: [],
      });
    }

    const ids = leerIdsEstadoPoliza(this.config);
    const estado = await this.leerEstado(pc, ids);
    const historial = estado.historial.map((e) => this.aEstado(e, ids));
    const tipoActa = this.tipoActaSiExiste();
    const actas =
      tipoActa === null ? [] : await this.leerActasActivas(polizaId, tipoActa);

    const actores: ActorPoliza[] = permisos.autoriza(pc.unidad)
      ? ['abogado', 'jefe']
      : [];
    const rolSupervisor = leerRolSupervisorPoliza(this.config);
    // Las acciones del supervisor solo se ofrecen al principal. Si no se puede verificar
    // (contrato sin supervisor, servicio caído), la consulta responde igual con un aviso.
    let aviso: string | null = null;
    const esperaSupervisor =
      accionesPermitidasPoliza(
        pc.unidad,
        estado.actual,
        permisos.roles,
        ['supervisor'],
        rolSupervisor,
      ).length > 0;
    if (esperaSupervisor) {
      const verificacion = await this.supervisorPrincipal.verificar(
        pc.contratoId,
        authorization,
      );
      if (verificacion.esPrincipal) {
        actores.push('supervisor');
      } else if (verificacion.status !== HttpStatus.FORBIDDEN) {
        aviso = verificacion.mensaje;
      }
    }
    const acciones = accionesPermitidasPoliza(
      pc.unidad,
      estado.actual,
      permisos.roles,
      actores,
      rolSupervisor,
    );

    return this.respuestaConsulta({
      ...base,
      estado: estado.inferido
        ? this.estadoInferido(ids)
        : historial.length > 0
          ? historial[historial.length - 1]
          : null,
      historial,
      acta: actas.length > 0 ? actas[actas.length - 1] : null,
      ...(aviso && { aviso }),
      acciones: acciones.map((t) => ({
        evento: t.evento,
        actividad: t.actividad,
        actor: t.actor,
        // Rol que el MF envía como usuario_rol: así no copia la tabla de roles.
        rol: rolDelActor(pc.unidad, t.actor, rolSupervisor),
        destino: t.destino,
        ...(t.siguiente && { siguiente: t.siguiente }),
        requiere_motivo: !!t.requiereMotivo,
        requiere_documento:
          t.acta === 'reemplazar' && estado.actual !== t.destino,
      })),
    });
  }

  // ------------------------------------------------- amparos (POST/PUT/DELETE)

  /**
   * Póliza a la que hoy pertenece el amparo guardado (`null` si no tiene). Si el amparo no
   * existe responde `undefined`, para que la ruta siga y el CRUD responda su 404; si no se
   * puede consultar, 502.
   */
  async polizaDelAmparo(amparoId: number): Promise<number | null | undefined> {
    let data: any;
    try {
      data = await this.llamarCrud(
        'consultar el amparo',
        () =>
          this.crud.get(`${RECURSOS_CRUD.amparoPoliza}/${amparoId}`, {
            reintentos: true,
          }),
        [HttpStatus.NOT_FOUND],
      );
    } catch (error) {
      if (
        error instanceof HttpException &&
        error.getStatus() === HttpStatus.NOT_FOUND
      ) {
        return undefined;
      }
      throw error;
    }
    if (!data?.Data?.id) return undefined;
    return idDePoliza(data.Data.poliza_id);
  }

  /**
   * 409 si alguna de las pólizas es de Rectoría y no está en POR_REGISTRAR_ACTA ni RECHAZADA:
   * sus amparos no se crean, modifican ni desactivan. Consulta todas antes de responder, así
   * un lote no escribe nada si una está bloqueada. Siguen como hoy las pólizas de unidades sin
   * el flujo (IDEXUD), las de Rectoría sin estado y con el contrato fuera de MINUTA_APROBADA,
   * y las que no existen o están inactivas (el CRUD responde lo que corresponda). Si no se
   * puede consultar una póliza, su contrato o su estado: 502.
   */
  async exigirAmparosEditables(polizaIds: number[]): Promise<void> {
    const bloqueadas: Array<{ poliza_id: number; estado: string }> = [];
    for (const polizaId of [...new Set(polizaIds)]) {
      const pc = await this.leerPolizaYContrato(polizaId).catch((error) => {
        if (
          error instanceof HttpException &&
          error.getStatus() === HttpStatus.NOT_FOUND
        ) {
          return null;
        }
        throw error;
      });
      if (!pc || !tieneFlujoPoliza(pc.unidad)) continue;

      const { actual } = await this.leerEstado(
        pc,
        leerIdsEstadoPoliza(this.config),
      );
      if (actual !== null && !ESTADOS_AMPAROS_EDITABLES.includes(actual)) {
        bloqueadas.push({ poliza_id: polizaId, estado: actual });
      }
    }
    if (bloqueadas.length === 0) return;

    const detalle = bloqueadas
      .map((b) => `la póliza ${b.poliza_id} está en ${b.estado}`)
      .join('; ');
    throw this.error(
      HttpStatus.CONFLICT,
      `No se pueden modificar los amparos: ${detalle}. Los amparos solo se modifican con la ` +
        `póliza en ${ESTADOS_AMPAROS_EDITABLES.join(' o ')}`,
      { polizas_bloqueadas: bloqueadas },
    );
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

  /**
   * Valida el token (401) y, si hay actor, que su rol sea uno de los del usuario (403). Un
   * usuario sin unidad ejecutora (p. ej. el supervisor) recibe sus roles sin unidades.
   */
  private async permisosDe(
    authorization: string | undefined,
    actor?: Actor,
  ): Promise<PermisosUnidadUsuario> {
    let permisos: PermisosUnidadUsuario;
    try {
      permisos = await this.autorizacion.obtenerPermisosUnidad(authorization);
    } catch (error) {
      if (
        !(error instanceof HttpException) ||
        error.getStatus() !== HttpStatus.FORBIDDEN
      ) {
        throw error;
      }
      const roles = await this.autorizacion.obtenerRolesUsuario(authorization);
      permisos = {
        esJefe: false,
        unidadesPermitidas: [],
        roles,
        autoriza: () => false,
      };
    }
    if (actor && !permisos.roles.includes(actor.usuario_rol)) {
      throw this.prohibido(
        `El rol ${actor.usuario_rol} no está entre los roles de su usuario`,
      );
    }
    return permisos;
  }

  /** POST y PUT /polizas: 422 si la unidad no registra pólizas; 403 por unidad o rol. */
  private validarRegistroEnUnidad(
    unidad: number,
    permisos: PermisosUnidadUsuario,
    actor: Actor,
  ): void {
    const roles = ROLES_REGISTRO_POLIZA[unidad];
    if (!roles) {
      throw this.noProcesable(
        `La unidad ejecutora ${unidad} no tiene definido el registro de pólizas`,
      );
    }
    if (!permisos.autoriza(unidad)) {
      throw this.prohibido(
        'No tiene permisos para operar pólizas en la unidad ejecutora del contrato',
      );
    }
    if (!roles.includes(actor.usuario_rol)) {
      throw this.prohibido(
        `El rol ${actor.usuario_rol} no puede registrar ni editar pólizas de esta unidad ejecutora`,
      );
    }
  }

  private validarEvento(
    unidad: number,
    actual: CodigoEstadoPoliza | null,
    evento: string,
    rol: string,
    rolSupervisor: string | null = null,
  ): TransicionPoliza {
    const validacion = validarEventoPoliza(
      unidad,
      actual,
      evento,
      rol,
      rolSupervisor,
    );
    // Sin strictNullChecks, `in` es lo que estrecha la unión.
    if (!('motivo' in validacion)) return validacion.transicion;

    this.logger.warn(
      `Evento de póliza rechazado (${validacion.motivo}): unidad ${unidad}, ` +
        `actual ${actual}, evento ${evento}, rol ${rol}`,
    );
    if (validacion.motivo === 'unidad') throw this.unidadSinFlujo(unidad);
    if (validacion.motivo === 'rol') {
      throw this.prohibido(
        `El rol ${rol} no puede ejecutar ${evento} sobre la póliza en ${actual ?? 'sin estado'}`,
      );
    }
    throw this.conflicto(
      `La póliza está en ${actual ?? 'sin estado'} y no permite ${evento}. ` +
        'Actualice la consulta e intente de nuevo',
    );
  }

  /**
   * Abogado y jefe: la unidad del contrato debe estar entre las del usuario. Supervisor: debe
   * ser el supervisor principal del contrato (ver SupervisorPrincipalService).
   */
  private async validarActor(
    actor: ActorPoliza,
    pc: PolizaYContrato,
    permisos: PermisosUnidadUsuario,
    authorization: string | undefined,
  ): Promise<void> {
    if (actor === 'supervisor') {
      await this.supervisorPrincipal.exigirPrincipal(
        pc.contratoId,
        authorization,
      );
      return;
    }
    if (!permisos.autoriza(pc.unidad)) {
      throw this.prohibido(
        'No tiene permisos para operar pólizas en la unidad ejecutora del contrato',
      );
    }
  }

  /**
   * Documento que usa el evento: el que exige registrar-acta (validado en el DTO) y el de
   * aprobar del jefe; el supervisor no envía documento, y al completar una aprobación ya
   * registrada (desde ACTA_APROBADA_JEFE) se ignora.
   */
  private documentoDelEvento(
    transicion: TransicionPoliza,
    actual: CodigoEstadoPoliza | null,
    cambio: RegistrarEstadoPolizaDto,
  ): DocumentoActaPolizaDto | null {
    if (transicion.acta !== 'reemplazar') {
      if (cambio.documento) {
        throw this.solicitudInvalida(
          `documento no aplica para ${transicion.evento} del ${transicion.actor}`,
        );
      }
      return null;
    }
    if (actual === transicion.destino) return null;
    if (!cambio.documento) {
      throw this.solicitudInvalida(
        `documento es obligatorio para ${transicion.evento}: el acta firmada`,
      );
    }
    return cambio.documento;
  }

  /** 422 si el contrato no está en MINUTA_APROBADA (6817). */
  private async validarContratoParaPoliza(contratoId: number): Promise<void> {
    const actual = await this.leerEstadoInternoContrato(contratoId);
    if (actual !== ESTADO_CONTRATO_PARA_POLIZA) {
      throw this.noProcesable(
        `El contrato ${contratoId} debe estar en MINUTA_APROBADA (${ESTADO_CONTRATO_PARA_POLIZA}) ` +
          `para registrar la póliza; está en ${actual ?? 'sin estado'}`,
      );
    }
  }

  // ------------------------------------------------------------------ lecturas

  private async leerPolizaYContrato(
    polizaId: number,
  ): Promise<PolizaYContrato> {
    const poliza = await this.leerPoliza(polizaId);
    const contratoId = Number(
      poliza.contrato_general_id?.id ?? poliza.contrato_general_id,
    );
    const contrato = await this.leerContrato(contratoId);
    return { poliza, contratoId, unidad: Number(contrato.unidad_ejecutora_id) };
  }

  /**
   * Estado actual de la póliza. Una póliza sin estados de Rectoría, con el contrato en
   * MINUTA_APROBADA, se toma como POR_REGISTRAR_ACTA (anterior al flujo).
   */
  private async leerEstado(
    pc: PolizaYContrato,
    ids: IdsEstadoPoliza,
  ): Promise<EstadoActualPoliza> {
    const polizaId = Number(pc.poliza.id);
    const historial = await this.leerHistorial(polizaId);
    const ultimo = historial[historial.length - 1];
    if (ultimo) {
      const actual = codigoEstadoPoliza(
        ids,
        Number(ultimo.estado_parametro_id),
      );
      if (actual === null) {
        // Un estado que no es de este flujo (p. ej. ids cambiados en la configuración).
        throw this.errorServicioExterno(
          `La póliza ${polizaId} tiene el estado ${ultimo.estado_parametro_id}, que no corresponde ` +
            'a los ids configurados en POLIZA_ESTADO_*_ID',
          null,
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
      return { historial, actual, inferido: false };
    }
    const enMinutaAprobada =
      (await this.leerEstadoInternoContrato(pc.contratoId)) ===
      ESTADO_CONTRATO_PARA_POLIZA;
    return enMinutaAprobada
      ? { historial, actual: 'POR_REGISTRAR_ACTA', inferido: true }
      : { historial, actual: null, inferido: false };
  }

  private async leerEstadoInternoContrato(
    contratoId: number,
  ): Promise<number | null> {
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
    return estado ? Number(estado.estado_interno_parametro_id) : null;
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

  /** Actas activas de la póliza, de la más antigua a la más reciente (la vigente al final). */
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
          sortby: 'fecha_creacion,id',
          order: 'asc',
          limit: 0,
        },
        reintentos: true,
      }),
    );
    return this.filas(data);
  }

  /** Tipo del acta para la consulta: sin la variable, la consulta no muestra el acta. */
  private tipoActaSiExiste(): number | null {
    try {
      return leerTipoDocumentoActaPoliza(this.config);
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- escrituras

  private async crearEnCrud(body: any): Promise<any> {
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
    return poliza;
  }

  private async registrarActa(
    polizaId: number,
    tipoActa: number,
    documento: DocumentoActaPolizaDto,
    actor: Actor,
  ): Promise<any> {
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
    return acta;
  }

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
      // Un 401 del CRUD (token ausente, inválido o vencido, #439) sale como 401 con el
      // formato del MID, sin el cuerpo del CRUD ni el token.
      if (
        error instanceof ErrorServicio &&
        error.respondio &&
        error.status === HttpStatus.UNAUTHORIZED
      ) {
        this.logger.warn(
          `gestion_contractual_crud rechazó la autenticación al ${operacion}`,
        );
        throw new NoAutorizadoException('gestion_contractual_crud');
      }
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

  private respuestaCreada(poliza: any, estado: any): CuerpoRespuestaPoliza {
    return {
      Success: true,
      Status: HttpStatus.CREATED,
      Message: estado
        ? 'Póliza registrada'
        : 'Póliza registrada sin flujo de estados',
      Data: { ...aFormaConsumidores(poliza), estado },
    };
  }

  private respuestaConsulta(data: any): CuerpoRespuestaPoliza {
    return {
      Success: true,
      Status: HttpStatus.OK,
      Message: 'Estados de la póliza',
      Data: data,
    };
  }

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
      inferido: false,
    };
  }

  /** POR_REGISTRAR_ACTA de una póliza anterior al flujo: no hay registro en estado_poliza. */
  private estadoInferido(ids: IdsEstadoPoliza) {
    return {
      id: null,
      estado_parametro_id: ids.POR_REGISTRAR_ACTA,
      codigo: 'POR_REGISTRAR_ACTA',
      motivo: null,
      usuario_id: null,
      usuario_rol: null,
      fecha_creacion: null,
      inferido: true,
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

  private unidadSinFlujo(unidad: number) {
    return this.noProcesable(
      `La unidad ejecutora ${unidad} no tiene definido el flujo del acta de aprobación de póliza`,
    );
  }

  /**
   * 401 del CRUD a mitad de una operación ya iniciada: el mismo mensaje de
   * NoAutorizadoException, más lo que se hizo para no dejarla a medias.
   */
  private noAutorizado(detalle: string, data: Record<string, unknown>) {
    return this.error(
      HttpStatus.UNAUTHORIZED,
      `${new NoAutorizadoException('gestion_contractual_crud').message}: ${detalle}`,
      data,
    );
  }

  private errorServicioExterno(
    mensaje: string,
    data: any = null,
    status: number = HttpStatus.BAD_GATEWAY,
  ) {
    return this.error(status, mensaje, data);
  }
}
