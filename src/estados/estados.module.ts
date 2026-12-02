import { Module } from '@nestjs/common';
import { EstadosService } from './estados.service';
import { EstadosController } from './estados.controller';
import { ParametroModule } from '../parametro/parametro.module';
import { ServiciosModule } from '../services/servicios.module';

@Module({
  imports: [ParametroModule, ServiciosModule],
  controllers: [EstadosController],
  providers: [EstadosService],
})
export class EstadosModule {}

