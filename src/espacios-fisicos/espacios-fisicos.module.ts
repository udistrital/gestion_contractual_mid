import { Module } from '@nestjs/common';
import { EspaciosFisicosService } from './espacios-fisicos.service';
import { EspaciosFisicosController } from './espacios-fisicos.controller';
import { oikosConfig } from '../config/oikos.config';
import { ConfigModule } from '@nestjs/config';
import { ServiciosModule } from '../services/servicios.module';

@Module({
  imports: [
    ConfigModule.forFeature(oikosConfig),
    ServiciosModule,
  ],
  controllers: [EspaciosFisicosController],
  providers: [EspaciosFisicosService],
  exports: [EspaciosFisicosService],
})
export class EspaciosFisicosModule {}
