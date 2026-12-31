import { Module } from '@nestjs/common';
import { ContratoGeneralService } from './contrato-general.service';
import { ContratoGeneralController } from './contrato-general.controller';
import { AutorizacionUnidadService } from './autorizacion-unidad.service';
import { AlcanceOrdenadorService } from './alcance-ordenador.service';
import { ParametroService } from '../parametro/parametro.service';
import { ParametroModule } from 'src/parametro/parametro.module';
import { ServiciosModule } from '../services/servicios.module';

@Module({
  imports: [ParametroModule, ServiciosModule],
  controllers: [ContratoGeneralController],
  providers: [
    ContratoGeneralService,
    AutorizacionUnidadService,
    AlcanceOrdenadorService,
  ],
})
export class ContratoGeneralModule {}