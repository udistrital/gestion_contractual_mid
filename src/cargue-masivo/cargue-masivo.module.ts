import { Module } from '@nestjs/common';
import { CargueMasivoController } from './cargue-masivo.controller';
import { CargueMasivoService } from './cargue-masivo.service';
import { ServiciosModule } from '../services/servicios.module';

@Module({
  imports: [ServiciosModule],
  controllers: [CargueMasivoController],
  providers: [CargueMasivoService],
})
export class CargueMasivoModule {}