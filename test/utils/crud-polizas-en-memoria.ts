/**
 * gestion_contractual_crud en memoria para las pruebas del flujo de pólizas (#447): contratos,
 * estados del contrato, supervisores, pólizas, estados de póliza, documentos de contrato y amparos, con el formato
 * de consulta del CRUD (query=campo:valor, sortby, order, limit) y borrado lógico en DELETE.
 * Las pruebas unitarias lo usan detrás de un GestionContractualCrudService simulado; las e2e,
 * detrás de nock.
 */

export type MetodoCrud = 'get' | 'post' | 'put' | 'delete';

export interface FallaSimulada {
  metodo: MetodoCrud;
  /** Recurso sin id: 'polizas', 'estados-poliza', 'documentos-contratos'… */
  recurso: string;
  /** Status de la respuesta; 0 simula que el CRUD no responde. Por defecto 500. */
  status?: number;
  /** Veces que falla; por defecto todas. */
  veces?: number;
  /** Llamadas que coinciden y se dejan pasar antes de fallar; por defecto 0. */
  saltar?: number;
}

export interface RespuestaSimulada {
  status: number;
  body: any;
}

export class CrudPolizasEnMemoria {
  readonly contratos = new Map<number, any>();
  readonly estadosContrato: any[] = [];
  readonly polizas = new Map<number, any>();
  readonly estadosPoliza: any[] = [];
  readonly documentos: any[] = [];
  readonly supervisores: any[] = [];
  readonly amparos: any[] = [];
  readonly llamadas: Array<{ metodo: MetodoCrud; ruta: string; body?: any }> =
    [];
  fallas: FallaSimulada[] = [];

  private secuencia = 1000;
  private reloj = Date.UTC(2026, 11, 22, 8, 0, 0);

  conContrato(id: number, unidad: number, estadoInterno: number | null): this {
    this.contratos.set(id, { id, unidad_ejecutora_id: unidad, activo: true });
    if (estadoInterno !== null) {
      this.estadosContrato.push(
        this.fila({
          contrato_general_id: { id },
          estado_interno_parametro_id: estadoInterno,
          actual: true,
        }),
      );
    }
    return this;
  }

  conPoliza(
    id: number,
    contratoId: number,
    extra: Record<string, any> = {},
  ): this {
    this.polizas.set(id, {
      ...this.fila({ contrato_general_id: { id: contratoId } }),
      id,
      ...extra,
    });
    return this;
  }

  conEstadoPoliza(polizaId: number, estadoParametroId: number): this {
    this.estadosPoliza.push(
      this.fila({
        poliza_id: { id: polizaId },
        estado_parametro_id: estadoParametroId,
        usuario_id: 1,
        usuario_rol: 'ABOGADO_CONTRATACION_RECTOR',
      }),
    );
    return this;
  }

  /** Supervisor del contrato; el documento es numérico, como en supervisor_contrato. */
  conSupervisor(
    contratoId: number,
    documento: number | null,
    extra: Record<string, any> = {},
  ): this {
    this.supervisores.push(
      this.fila({
        contrato_general_id: { id: contratoId },
        supervisor_id: documento,
        documento,
        ...extra,
      }),
    );
    return this;
  }

  /** Amparo del contrato; sin póliza si `polizaId` es null. */
  conAmparo(
    contratoId: number,
    polizaId: number | null,
    extra: Record<string, any> = {},
  ): this {
    this.amparos.push(
      this.fila({
        contrato_general_id: { id: contratoId },
        poliza_id: polizaId === null ? null : { id: polizaId },
        amparo_id: 1,
        valor: 1000,
        ...extra,
      }),
    );
    return this;
  }

  conDocumento(doc: Record<string, any>): this {
    this.documentos.push(this.fila(doc));
    return this;
  }

  fallar(falla: FallaSimulada): this {
    this.fallas.push(falla);
    return this;
  }

  escrituras(): string[] {
    return this.llamadas
      .filter((l) => l.metodo !== 'get')
      .map((l) => `${l.metodo.toUpperCase()} ${l.ruta}`);
  }

  responder(
    metodo: MetodoCrud,
    rutaCompleta: string,
    params: Record<string, any> = {},
    body?: any,
  ): RespuestaSimulada {
    const ruta = rutaCompleta.replace(/^\/?(v1\/)?/, '').replace(/\/$/, '');
    this.llamadas.push({ metodo, ruta, body });
    const [recurso, idTexto] = ruta.split('/');
    const id = idTexto ? Number(idTexto) : null;

    const falla = this.fallas.find(
      (f) => f.metodo === metodo && f.recurso === recurso && (f.veces ?? 1) > 0,
    );
    if (falla && (falla.saltar ?? 0) > 0) {
      falla.saltar--;
    } else if (falla) {
      if (falla.veces !== undefined) falla.veces--;
      const status = falla.status ?? 500;
      return {
        status,
        body:
          status === 0
            ? null
            : {
                Success: false,
                Status: status,
                Message: 'falla simulada',
                Data: null,
              },
      };
    }

    const tabla = this.tabla(recurso);
    if (!tabla) return { status: 404, body: {} };

    if (metodo === 'get' && id === null) {
      return this.ok(200, this.consultar(tabla, params));
    }
    if (metodo === 'get') {
      const fila = tabla.find((f) => f.id === id);
      return fila
        ? this.ok(200, fila)
        : { status: 404, body: { Message: 'not found' } };
    }
    if (metodo === 'post') {
      const fila = this.fila({ ...body });
      if (recurso === 'polizas') this.polizas.set(fila.id, fila);
      else tabla.push(fila);
      return this.ok(201, fila);
    }
    const fila = tabla.find((f) => f.id === id);
    if (!fila) return { status: 404, body: { Message: 'not found' } };
    if (metodo === 'put') {
      Object.assign(fila, body, { id });
      return this.ok(200, fila);
    }
    // DELETE: borrado lógico; la póliza también desactiva sus documentos, como el CRUD.
    fila.activo = false;
    if (recurso === 'polizas') {
      this.documentos
        .filter((d) => d.entidad_tipo === 'poliza' && d.entidad_id === id)
        .forEach((d) => (d.activo = false));
    }
    return this.ok(200, { Id: id });
  }

  private tabla(recurso: string): any[] | null {
    switch (recurso) {
      case 'contratos-generales':
        return [...this.contratos.values()];
      case 'estados-contrato':
        return this.estadosContrato;
      case 'polizas':
        return [...this.polizas.values()];
      case 'estados-poliza':
        return this.estadosPoliza;
      case 'documentos-contratos':
        return this.documentos;
      case 'supervisores':
        return this.supervisores;
      case 'amparos-polizas':
        return this.amparos;
      default:
        return null;
    }
  }

  private consultar(tabla: any[], params: Record<string, any>): any[] {
    const condiciones = String(params.query ?? '')
      .split(',')
      .filter(Boolean)
      .map((c) => c.split(':'));
    let filas = tabla.filter((fila) =>
      condiciones.every(([campo, valor]) => {
        const actual = campo
          .split('.')
          .reduce((obj, parte) => (obj == null ? obj : obj[parte]), fila);
        return String(actual) === valor;
      }),
    );
    if (params.sortby) {
      const campos = String(params.sortby).split(',');
      const signo = String(params.order ?? 'asc') === 'desc' ? -1 : 1;
      filas = [...filas].sort((a, b) => {
        for (const campo of campos) {
          if (a[campo] < b[campo]) return -signo;
          if (a[campo] > b[campo]) return signo;
        }
        return 0;
      });
    }
    const limite = params.limit === undefined ? 10 : Number(params.limit);
    if (limite > 0) filas = filas.slice(0, limite);
    // Como el CRUD Beego: sin resultados responde [{}].
    return filas.length > 0 ? filas.map((f) => ({ ...f })) : [{}];
  }

  private fila(datos: Record<string, any>): any {
    this.reloj += 1000;
    return {
      id: ++this.secuencia,
      activo: true,
      ...datos,
      fecha_creacion: new Date(this.reloj).toISOString(),
    };
  }

  private ok(status: number, data: any): RespuestaSimulada {
    return {
      status,
      body: {
        Success: true,
        Status: String(status),
        Message: 'Request successful',
        Data: data,
      },
    };
  }
}
