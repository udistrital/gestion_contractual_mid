import { Module } from '@nestjs/common';
import { CargueMasivoMidService } from './cargue-masivo-mid.service';
import { GestionContractualCrudService } from './gestion-contractual-crud.service';
import { OikosService } from './oikos.service';
import { OrdenadorSupervisorMidService } from './ordenador-supervisor-mid.service';
import { ParametrosCrudService } from './parametros-crud.service';
import { ProveedoresMidService } from './proveedores-mid.service';
import { TercerosCrudService } from './terceros-crud.service';
import { Wso2OauthService } from './wso2-oauth.service';
import { AutenticacionMidService } from './autenticacion-mid.service';

// Servicios externos de la capa de servicios. Usan el ConfigService global.
export const SERVICIOS_EXTERNOS = [
  CargueMasivoMidService,
  GestionContractualCrudService,
  OikosService,
  OrdenadorSupervisorMidService,
  ParametrosCrudService,
  ProveedoresMidService,
  TercerosCrudService,
  Wso2OauthService,
  AutenticacionMidService,
];

@Module({
  providers: SERVICIOS_EXTERNOS,
  exports: SERVICIOS_EXTERNOS,
})
export class ServiciosModule {}
