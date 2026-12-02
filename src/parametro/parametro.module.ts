import { Module } from '@nestjs/common';
import { ParametroService } from './parametro.service';
import { ParametrosController } from './parametro.controller';
import { ServiciosModule } from '../services/servicios.module';

@Module({
  imports: [ServiciosModule],
  controllers: [ParametrosController],
  providers: [ParametroService],
  exports: [ParametroService],
})
export class ParametroModule {}
