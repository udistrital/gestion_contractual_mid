import { Module } from '@nestjs/common';
import { OrdenadoresService } from './ordenadores.service';
import { ParametroService } from '../parametro/parametro.service';
import { OrdenadoresController } from './ordenadores.controller';
import { ServiciosModule } from '../services/servicios.module';

@Module({
  imports: [ServiciosModule],
  controllers: [OrdenadoresController],
  providers: [OrdenadoresService, ParametroService],
})
export class OrdenadoresModule {}