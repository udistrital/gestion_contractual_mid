import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CDPResponse,
  LugarEjecucionResponse,
  ParametroBase,
  ProveedorResponse,
  StandardResponse,
} from 'src/interfaces/responses.interface';
import { ParametroService } from 'src/parametro/parametro.service';
import { GestionContractualCrudService } from '../services/gestion-contractual-crud.service';
import { ProveedoresMidService } from '../services/proveedores-mid.service';
import { validarRespuesta } from '../services/respuesta-servicio';

interface ContratoResponse {
  Status: string;
  Data: any;
}

interface variablesResponse {
  objeto?: any; ///
  actividades?: any; ///
  valorPesos?: any;
  valorTexto?: any;
  numero_cdp_id?: any;
  vigencia_cdp?: any;
  rubro_cdp?: any; ///
  plazoEjecucion?: any;
  unidadEjecutoraId?: any;
  supervisor?: any; ///
  ciudad_id?: any;
  especificaciones?: any; ///
  modoPago?: any;
  nom_arrendador?: any; ///
  nit_arrendador?: any; ///
  dir_arrendador?: any; ///
  nombre_completo_proveedor?: any;
  numero_documento?: any;
  ordenadorId?: any;
  cargo_ordenador?: any; ///
  sede_id?: any;
  telefono_oficina?: any; ///
  correo_ordenador?: any; ///
  representante?: any; ///
  direccion?: any;
  telefono_contratista?: any; ///
  correo?: any;
  oficina_supervisora?: any; ///
}

@Injectable()
export class VariablesClausulasService {
  private readonly gestionContractualCrud: GestionContractualCrudService;
  private readonly proveedoresMid: ProveedoresMidService;

  private readonly UNIDADES = [
    '',
    'un',
    'dos',
    'tres',
    'cuatro',
    'cinco',
    'seis',
    'siete',
    'ocho',
    'nueve',
    'diez',
    'once',
    'doce',
    'trece',
    'catorce',
    'quince',
    'dieciséis',
    'diecisiete',
    'dieciocho',
    'diecinueve',
  ];

  private readonly DECENAS = [
    '',
    '',
    'veinte',
    'treinta',
    'cuarenta',
    'cincuenta',
    'sesenta',
    'setenta',
    'ochenta',
    'noventa',
  ];

  private readonly CENTENAS = [
    '',
    'ciento',
    'doscientos',
    'trescientos',
    'cuatrocientos',
    'quinientos',
    'seiscientos',
    'setecientos',
    'ochocientos',
    'novecientos',
  ];

  private convertirGrupo(n: number): string {
    let resultado = '';
    if (n === 0) return '';
    if (n === 100) return 'cien';
    const centenas = Math.floor(n / 100);
    if (centenas > 0) {
      resultado += this.CENTENAS[centenas] + ' ';
    }

    const decenas = n % 100;
    if (decenas > 0) {
      if (decenas < 20) {
        resultado += this.UNIDADES[decenas];
      } else {
        const unidades = decenas % 10;
        const decenasPiso = Math.floor(decenas / 10);
        if (unidades === 0) {
          resultado += this.DECENAS[decenasPiso];
        } else {
          resultado +=
            this.DECENAS[decenasPiso] +
            ' y ' +
            this.UNIDADES[unidades].toLowerCase();
        }
      }
    }

    return resultado.trim();
  }

  private numeroATexto(numero: number): string {
    if (numero === 0) return 'cero';
    if (numero < 0) return 'Menos ' + this.numeroATexto(Math.abs(numero));

    let resultado = '';
    const billones = Math.floor(numero / 1000000000000);
    const millones = Math.floor((numero % 1000000000000) / 1000000);
    const miles = Math.floor((numero % 1000000) / 1000);
    const resto = numero % 1000;

    if (billones > 0) {
      resultado +=
        this.convertirGrupo(billones) +
        ' billon' +
        (billones > 1 ? 'es ' : ' ');
    }
    if (millones > 0) {
      resultado +=
        this.convertirGrupo(millones) +
        ' millon' +
        (millones > 1 ? 'es ' : ' ');
    }
    if (miles > 0) {
      resultado += this.convertirGrupo(miles) + ' mil ';
    }
    if (resto > 0) {
      resultado += this.convertirGrupo(resto);
    }

    return resultado.trim();
  }

  private readonly parameterMap = {
    ordenadorId: 1, ///
    plazoEjecucion: 180,
    unidadEjecutoraId: 7,
    ciudad_id: 101, ///
    sede_id: 301, ///
  } as const;

  constructor(
    private readonly configService: ConfigService,
    private readonly parametroService: ParametroService,
  ) {
    this.gestionContractualCrud = new GestionContractualCrudService(
      this.configService,
    );
    this.proveedoresMid = new ProveedoresMidService(this.configService);
  }

  private async cargarCacheParametros(): Promise<
    Map<number, Map<number, ParametroBase>>
  > {
    const tiposParametros = new Array(Object.values(this.parameterMap))[0];

    const tiposParametrosIds = tiposParametros.map((t) => t.toString());

    const cacheParametros =
      await this.parametroService.getParametrosIndexados(tiposParametrosIds);

    return cacheParametros;
  }

  private async transformarVariables(
    variables: variablesResponse,
    cacheParametros: Map<number, Map<number, string>>,
  ): Promise<variablesResponse> {
    const variablesTransformadas = { ...variables };

    Object.entries(this.parameterMap).forEach(([key, tipoParametroId]) => {
      if (variables[key] != null) {
        const parametrosMap = cacheParametros.get(tipoParametroId);
        if (parametrosMap && parametrosMap.has(variables[key])) {
          variablesTransformadas[key] = parametrosMap.get(variables[key]);
        }
      }
    });

    return variablesTransformadas;
  }

  async dataVaribles(
    id: string,
    doc: string,
  ): Promise<StandardResponse<variablesResponse>> {
    try {
      const data = validarRespuesta(
        await this.gestionContractualCrud.get<ContratoResponse>(
          `contratos-generales/${id}`,
        ),
      );

      if (data.Data == undefined) {
        return {
          Success: false,
          Status: HttpStatus.NOT_FOUND,
          Message: 'Contrato no encontrado',
        };
      }

      const infoContrato = data.Data;
      const cdpInfo = await this.obetenerCDP(id);
      const proveedorInfo = await this.obetenerProveedor(doc);
      const lugarEjecucionInfo = await this.obetenerLugarEjecucion(id);

      const filteredResponse: variablesResponse = {
        // objeto:
        // actividades:
        valorPesos: infoContrato.valorPesos,
        valorTexto: this.numeroATexto(infoContrato.valorPesos),
        numero_cdp_id: cdpInfo?.numero_cdp_id,
        vigencia_cdp: cdpInfo?.vigencia_cdp,
        // rubro_cdp:
        plazoEjecucion: infoContrato.plazoEjecucion,
        unidadEjecutoraId: infoContrato.unidadEjecutoraId,
        // supervisor:
        ciudad_id: lugarEjecucionInfo?.ciudad_id,
        // especificaciones:
        modoPago: infoContrato.modoPago,
        // nom_arrendador:
        // nit_arrendador:
        // dir_arrendador:
        nombre_completo_proveedor:
          proveedorInfo?.proveedor?.nombre_completo_proveedor,
        numero_documento: proveedorInfo?.proveedor?.numero_documento,
        ordenadorId: infoContrato.ordenadorId,
        // cargo_ordenador:
        sede_id: lugarEjecucionInfo?.sede_id,
        // telefono_oficina:
        // correo_ordenador:
        // representante:
        direccion: proveedorInfo?.proveedor?.direccion,
        // telefono_contratista:
        correo: proveedorInfo?.proveedor?.correo,
        // oficina_supervisora:
      };

      // Transformar los parámetros
      /*const cacheParametros = await this.cargarCacheParametros();
      filteredResponse = await this.transformarVariables(filteredResponse, cacheParametros);
*/
      return {
        Success: true,
        Status: HttpStatus.OK,
        Message: 'Variables de contrato encontradas',
        Data: filteredResponse,
      };
    } catch (error: any) {
      return {
        Success: false,
        Status: error.status || 500,
        Message: error.message || 'Error al consultar el contrato',
      };
    }
  }

  async obetenerCDP(id: string): Promise<CDPResponse> {
    try {
      const data = validarRespuesta(
        await this.gestionContractualCrud.get<ContratoResponse>(
          `cdp/contrato/${id}`,
        ),
      );
      return data.Data[0];
    } catch (error) {
      return null;
    }
  }

  async obetenerLugarEjecucion(
    id: string,
  ): Promise<LugarEjecucionResponse<any>> {
    try {
      return validarRespuesta(
        await this.gestionContractualCrud.get<LugarEjecucionResponse<any>>(
          `lugares-ejecucion/contrato/${id}`,
        ),
      );
    } catch (error) {
      return null;
    }
  }

  async obetenerProveedor(doc: string): Promise<ProveedorResponse> {
    try {
      const data = validarRespuesta(
        await this.proveedoresMid.get<ContratoResponse>(
          `contratistas?id=${doc}`,
        ),
      );
      return data.Data;
    } catch (error) {
      return null;
    }
  }
}
