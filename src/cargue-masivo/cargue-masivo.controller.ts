import {
  Controller,
  Post,
  Body,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { CargueMasivoService } from './cargue-masivo.service';
import { ConfigService } from '@nestjs/config';
import { CargueMasivoMidService } from '../services/cargue-masivo-mid.service';
import {
  ErrorServicio,
  validarRespuesta,
} from '../services/respuesta-servicio';

@Controller('cargue-masivo')
export class CargueMasivoController {
  private readonly cargueMasivoMid = new CargueMasivoMidService(
    this.configService,
  );

  constructor(
    private readonly configService: ConfigService,
    private readonly cargueMasivoService: CargueMasivoService,
  ) {}

  @Post('especificaciones-tecnicas')
  async cargueMasivo(@Body() payload: any): Promise<any> {
    try {
      const { base64data, complement } = payload;
      const estructura = await this.cargueMasivoService.crearEstructura(
        base64data,
        complement,
      );
      return validarRespuesta(
        await this.cargueMasivoMid.post('registro-datos-archivo', estructura),
      );
    } catch (error) {
      console.error('Error procesando la solicitud:', error);
      if (error instanceof ErrorServicio && error.respondio) {
        throw new HttpException(
          `Error en el serverless: ${error.data?.message || error.message}`,
          error.status,
        );
      }
      throw new HttpException(
        'Error procesando la solicitud',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
