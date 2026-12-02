import { Module } from '@nestjs/common';
import { PolizasController } from './polizas.controller';
import { AmparosPolizasController } from './amparos-polizas.controller';
import { PolizasService } from './polizas.service';
import { ServiciosModule } from '../services/servicios.module';

@Module({
  imports: [ServiciosModule],
  controllers: [PolizasController, AmparosPolizasController],
  providers: [PolizasService],
})
export class PolizasModule {}
