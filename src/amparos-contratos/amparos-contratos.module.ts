import { Module } from '@nestjs/common';
import { AmparosContratosService } from './amparos-contratos.service';
import { AmparosContratosController } from './amparos-contratos.controller';
import { ParametroModule } from 'src/parametro/parametro.module';
import { ServiciosModule } from '../services/servicios.module';

@Module({
  imports: [ParametroModule, ServiciosModule],
  controllers: [AmparosContratosController],
  providers: [AmparosContratosService],
})
export class AmparosContratosModule {}

