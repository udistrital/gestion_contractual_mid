import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { EstadosPolizaService, idDePoliza } from './estados-poliza.service';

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
