import { Module } from '@nestjs/common';
import { PolizasController } from './polizas.controller';
import { AmparosPolizasController } from './amparos-polizas.controller';
import { PolizasService } from './polizas.service';
import { ServiciosModule } from '../services/servicios.module';
import { AutorizacionUnidadService } from '../contrato-general/autorizacion-unidad.service';
import { EstadosPolizaController } from './estados-poliza.controller';
import { EstadosPolizaService } from './estados-poliza.service';

@Module({
  imports: [ServiciosModule],
  controllers: [
    PolizasController,
    AmparosPolizasController,
    EstadosPolizaController,
  ],
  providers: [PolizasService, EstadosPolizaService, AutorizacionUnidadService],
})
export class PolizasModule {}
