import { Module } from '@nestjs/common';
import { TablerosController } from './tableros.controller';
import { TablerosService } from './tableros.service';
import { ServiciosModule } from '../services/servicios.module';

@Module({
  imports: [ServiciosModule],
  controllers: [TablerosController],
  providers: [TablerosService],
})
export class TablerosModule {}
