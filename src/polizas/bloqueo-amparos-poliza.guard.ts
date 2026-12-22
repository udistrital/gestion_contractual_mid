import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { EstadosPolizaService, idDePoliza } from './estados-poliza.service';

/**
 * Amparos de una póliza con el acta en curso (#447). Antes de crear, modificar o desactivar
 * amparos por el MID, valida que ninguna póliza afectada sea de Rectoría fuera de
 * POR_REGISTRAR_ACTA o RECHAZADA (409; 502 si no se puede consultar):
 * - POST (lote): las pólizas de todos los amparos, antes de crear ninguno.
 * - PUT /:id: la póliza donde está hoy el amparo guardado y la que llega en el cuerpo, para
 *   que no se mueva un amparo hacia o desde una póliza bloqueada.
 * - DELETE /:id: la póliza del amparo guardado.
 * Los amparos sin póliza, las pólizas sin flujo e IDEXUD siguen como antes. Los GET no se
 * validan. Quien escriba directo en gestion_contractual_crud no pasa por esta regla.
 */
@Injectable()
export class BloqueoAmparosPolizaGuard implements CanActivate {
  constructor(private readonly estadosPoliza: EstadosPolizaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const peticion = context.switchToHttp().getRequest();
    const metodo = String(peticion.method).toUpperCase();
    if (!['POST', 'PUT', 'DELETE'].includes(metodo)) return true;

    const polizas: number[] = [];
    const agregar = (valor: unknown) => {
      const id = idDePoliza(valor);
      if (id !== null) polizas.push(id);
    };
    const cuerpo = peticion.body;

    if (metodo === 'POST') {
      // Un cuerpo que no es arreglo lo rechaza el controlador (400).
      if (Array.isArray(cuerpo)) cuerpo.forEach((a) => agregar(a?.poliza_id));
    } else {
      // Un id que no es entero lo rechaza ParseIntPipe (400).
      const texto = String(peticion.params?.id ?? '');
      if (!/^\d{1,10}$/.test(texto)) return true;
      agregar(await this.estadosPoliza.polizaDelAmparo(Number(texto)));
      if (
        metodo === 'PUT' &&
        cuerpo &&
        typeof cuerpo === 'object' &&
        'poliza_id' in cuerpo
      ) {
        agregar(cuerpo.poliza_id);
      }
    }

    if (polizas.length > 0) {
      await this.estadosPoliza.exigirAmparosEditables(polizas);
    }
    return true;
  }
}
