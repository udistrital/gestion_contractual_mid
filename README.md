# Gestión Contractual MID - ARGO MID

API MID intermediaria entre el cliente ARGOv2 y el CURD de ARGO V2.

## Especificaciones Técnicas

### Tecnologías Implementadas y Versiones
* NodeJS 24
* NestJS 11
* Typescript 5.9.3
* [Docker](https://docs.docker.com/engine/install/)
* [Docker Compose](https://docs.docker.com/compose/)

### Variables de Entorno
```shell

GESTION_CONTRACTUAL_CRUD_SERVICE= [Endpoint gestión contractual crud, con o sin /v1/]
PARAMETROS_CRUD_SERVICE= [Endpoint parametros crud]
OIKOS_ESPACIOS_FISICOS_SERVICE= [Endpoint oikos]
PROVEEDORES_MID_SERVICE= [Endpoint de info proveedores]
TERCEROS_CRUD_SERVICE= [Endpoint terceros]
CARGUE_MASIVO_MID_SERVERLESS= [Endpoint cargue masivo]
ORDENADOR_SUPERVISOR_MID_SERVICE= [Endpoint info ordenadores y supervisores]
WSO2_OAUTH_SERVICE= [Opcional: endpoint OAuth2 WSO2 para /userinfo]
AUTENTICACION_MID_SERVICE= [Opcional: endpoint autenticacion_mid para /v1/token/userRol]
POLIZA_ESTADO_POR_REGISTRAR_ACTA_ID= [Id en Parámetros del estado POR_REGISTRAR_ACTA de la póliza]
POLIZA_ESTADO_ACTA_REGISTRADA_ID= [Id en Parámetros del estado ACTA_REGISTRADA de la póliza]
POLIZA_ESTADO_EN_REVISION_JEFE_ID= [Id en Parámetros del estado EN_REVISION_JEFE de la póliza]
POLIZA_ESTADO_ACTA_APROBADA_JEFE_ID= [Id en Parámetros del estado ACTA_APROBADA_JEFE de la póliza]
POLIZA_ESTADO_EN_REVISION_SUPERVISOR_ID= [Id en Parámetros del estado EN_REVISION_SUPERVISOR de la póliza]
POLIZA_ESTADO_RECHAZADA_ID= [Id en Parámetros del estado RECHAZADA de la póliza]
POLIZA_TIPO_DOCUMENTO_ACTA_ID= [Id en Parámetros (tipo 133, Documentos Contrato) del tipo de documento «Acta de aprobación de póliza»; por confirmar, sale del script de argo_documentacion]
POLIZA_ROL_SUPERVISOR= [Rol del supervisor que revisa el acta de póliza; vacía: su paso está deshabilitado (403)]

```
**NOTA:** Las variables se asignan en una archivo privado .env.

**NOTA:** Las peticiones a estos servicios están centralizadas en `src/services`. La URL se arma con el host de la variable y el endpoint mediante `src/utils/url.utils.ts`: la barra final es opcional y los servicios versionados (`GESTION_CONTRACTUAL_CRUD_SERVICE`, `PARAMETROS_CRUD_SERVICE`, `ORDENADOR_SUPERVISOR_MID_SERVICE`, `PROVEEDORES_MID_SERVICE` y `TERCEROS_CRUD_SERVICE`) reciben `/v1` si el host no lo trae, sin duplicarlo; `OIKOS_ESPACIOS_FISICOS_SERVICE` recibe `/v2`;  `CARGUE_MASIVO_MID_SERVERLESS` se usan sin versión. Cada servicio es una clase en `src/services` que extiende `ServicioHttpBase` y define su variable, su versión y su timeout; todas responden `{ status, data, error }` (si el servicio no responde, `status` 504 por timeout y 502 en otro caso). Los servicios se registran en `ServiciosModule` y se inyectan en los consumidores. Si falta `GESTION_CONTRACTUAL_CRUD_SERVICE`, `PARAMETROS_CRUD_SERVICE` u `ORDENADOR_SUPERVISOR_MID_SERVICE`, el MID no arranca.

### Ejecución del Proyecto
```shell
#1. Instalación del Gestor de Paquetes
corepack enable pnpm

#2. Instalación de Dependencias
pnpm install

# 3. Crear el archivo .env y asignar las variables de entorno
touch .env

# 4. Ejectuar el proyecto
pnpm start:dev (Modo Desarrollo)
```
Nota: Para otras plataformas de PNPM consultar la [documentación oficial](https://pnpm.io/installation)

Nota: En caso de no asignar el puerto en las variables de entorno, se asignará el puerto por defecto.
### Ejecución Dockerfile
```shell
# TODO
```

### Ejecución docker-compose
```shell
# TODO
```

### Ejecución Pruebas

Pruebas unitarias
```shell
# Test
pnpm test

# Se ejecutará jest, validando los casos de prueba en los archivos .spec.ts

pnpm test:cov
# Validar la cobertura de las pruebas
```

Pruebas e2e
```shell
pnpm test:e2e
# Ejecuta jest con configuración test/jest-e2e.json
```
Incluye `test/amparos-contratos.e2e-spec.ts` (service mockeado) y `test/amparos-contratos.nock-e2e-spec.ts` (CRUD y parámetros simulados con `nock`). Validan GET /amparos-contratos/:contratoId: respuestas exitosas, 400 por `contratoId` no entero, ausencia de amparos, reintentos y errores del servicio externo. No requieren servicios externos.

También incluye `test/polizas.nock-e2e-spec.ts` (CRUD simulado con `nock`). Valida que `polizas` y `amparos-polizas` reenvían ruta, query, body, status (200, 201, 400, 404, 500) y sobre de respuesta del CRUD, que un id no entero no llega al CRUD y que las escrituras no se reintentan.

Pruebas de integración (opt-in)
```shell
pnpm test:integration
# Requiere CRUD de gestión contractual y parámetros accesibles según .env.
# El contrato con amparos activos se toma de INTEGRATION_CONTRATO_ID (default 1).
# test/polizas.integration-spec.ts crea una póliza inactiva y un amparo en ese
# contrato y los deja inactivos al terminar. INTEGRATION_AMPARO_ID (default 6602)
# es el tipo de amparo usado.
```
Más detalle en [docs/amparos-contratos.md](docs/amparos-contratos.md).

## Reenvío del token y respuesta 401

Un middleware global guarda el `Authorization` de cada petición entrante en un
contexto propio de la petición (`AsyncLocalStorage`, en
`src/contexto-solicitud`). `ServicioHttpBase` lo agrega solo a los servicios
marcados con `reenviaToken: true`; hoy solo está marcado
`gestion_contractual_crud`. El token se conserva en los reintentos y en las
llamadas en paralelo, y no se mezcla entre peticiones simultáneas.

- Si el consumidor pasa su propio `Authorization` en `headers`, ese tiene prioridad.
- Si la petición llega sin token, no se agrega nada y el comportamiento es el de antes.
- Los demás servicios (parámetros, terceros, proveedores, ordenadores, Oikos,
  cargue masivo) no reciben el token.
- El token no se escribe en logs, errores ni respuestas.

Si `gestion_contractual_crud` responde 401, el MID responde HTTP 401 con su formato:

```json
{
  "Success": false,
  "Status": 401,
  "Message": "La solicitud no está autorizada en gestion_contractual_crud",
  "Data": null
}
```

Aplica en `GET /contratos-generales`, `GET /contratos-generales/:id`,
`GET /contratos-generales/ids/separados`, `POST /contratos-generales/consecutivo`,
`POST /contratos-generales/numero-contrato`, `POST /contratos-generales/estados`
(asignación del número al pasar a suscrito), `GET /amparos-contratos/:id`,
`GET /estados`, `GET /ordenadores/contrato/:id`, `GET /supervisores/contrato/:id`,
`POST /amparos-polizas` y `GET /variables-clausulas`. En `POST /amparos-polizas`,
si ya se creó algún amparo del lote, la respuesta sigue siendo la parcial (206).
También en el flujo de póliza (#447): `POST`, `PUT` y `GET /polizas`,
`GET` y `POST /polizas/estados`, y `PUT` y `DELETE /amparos-polizas`, incluida la
lectura del guard de amparos. Ver «Pólizas: estados del acta» para el 401 a mitad
de una operación. Los demás errores no cambian.

Pruebas: `src/contexto-solicitud/contexto-solicitud.spec.ts`,
`src/services/reenvio-token.spec.ts` y `test/reenvio-token.nock-e2e-spec.ts`.

## Módulos

### Amparos Contratos

Migrado desde `poliza_mid`. Consulta los amparos asociados a un contrato, cruzando la información con los parámetros de tipo amparo (`TipoParametroId:118`).

| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/amparos-contratos/:contratoId` | Obtiene los amparos del contrato indicado, resolviendo el nombre de cada amparo contra `PARAMETROS_CRUD_SERVICE` |

Depende de las variables de entorno `GESTION_CONTRACTUAL_CRUD_SERVICE` y `PARAMETROS_CRUD_SERVICE`.

Respuestas: `200` con amparos activos, `400` si `contratoId` no es un entero, `404` si el contrato no tiene amparos activos, `500` ante fallas de los servicios externos (3 reintentos con backoff). Documentación técnica en [docs/amparos-contratos.md](docs/amparos-contratos.md).

### Pólizas y Amparos de Pólizas

Intermediario entre `gestion_contractual_mf` y `gestion_contractual_crud` para registrar y consultar pólizas y sus amparos, según la arquitectura OAS (MF → MID → CRUD). Reenvía la petición al CRUD con la misma ruta, query y body, y devuelve el mismo sobre de respuesta (`Success`, `Status`, `Message`, `Data`, `Metadata`). El status HTTP lo define el MID (como en los demás controladores); el status del CRUD queda en el campo `Status` del body.

| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/polizas` | Consulta pólizas. Admite `query`, `limit`, `offset`, `sortBy`, `orderBy`, `fields`, `include` |
| POST | `/polizas` | Crea una póliza; en Rectoría registra su estado `POR_REGISTRAR_ACTA` (flujo del acta, ver abajo) |
| PUT | `/polizas/:id` | Actualiza una póliza en `POR_REGISTRAR_ACTA`, `ACTA_REGISTRADA` o `RECHAZADA` (Rectoría) |
| GET | `/polizas/estados?poliza_id=` | Estado actual, historial, acta vigente y acciones permitidas al usuario |
| POST | `/polizas/estados?poliza_id=` | Registra `registrar-acta`, `enviar-a-jefe`, `aprobar` o `rechazar` |
| GET | `/amparos-polizas` | Consulta amparos. Admite los mismos parámetros que `/polizas` |
| POST | `/amparos-polizas` | Crea amparos en lote (arreglo). `201`; si la creación es parcial el HTTP sigue siendo `201` y el body trae `Status: 206` |
| PUT | `/amparos-polizas/:id` | Actualiza un amparo o lo vincula a una póliza (`poliza_id`) |
| DELETE | `/amparos-polizas/:id` | Borrado lógico de un amparo |

Depende de la variable de entorno `GESTION_CONTRACTUAL_CRUD_SERVICE`.

Respuestas: las del CRUD (`200`, `201`, `400`, `404`, `500`), `400` si `:id` no es un entero (no se consulta el CRUD) y `500` si el CRUD no responde. Solo las consultas (GET) se reintentan (3 reintentos con backoff, únicamente ante fallas sin respuesta o `5xx`); las escrituras no se reintentan para no duplicar registros.

#### Flujo del acta de aprobación de póliza (udistrital/argo_documentacion#447)

Solo Rectoría. La tabla está en `src/polizas/maquina-estados-poliza.ts`, separada de la de la minuta. El regreso del contrato al contratista no se incluye.

| Evento | Origen | Destino | Actor | Requiere |
|--------|--------|---------|-------|----------|
| `registrar` (solo en `POST /polizas`) | sin póliza | `POR_REGISTRAR_ACTA` | `ABOGADO_CONTRATACION_RECTOR` | contrato en `MINUTA_APROBADA` (6817) |
| `registrar-acta` | `POR_REGISTRAR_ACTA` | `ACTA_REGISTRADA` | abogado | `documento` (acta firmada por el abogado); desactiva las actas anteriores |
| `enviar-a-jefe` | `ACTA_REGISTRADA` | `EN_REVISION_JEFE` | abogado | un acta activa; sin `documento` |
| `enviar-a-jefe` | `RECHAZADA` | `EN_REVISION_JEFE` | abogado | `documento` (acta corregida y firmada; sin él, `400`), que reemplaza la anterior |
| `aprobar` | `EN_REVISION_JEFE` | `ACTA_APROBADA_JEFE` y enseguida `EN_REVISION_SUPERVISOR` | `JEFE_CONTRATACION_RECTOR` | `documento` (acta con las dos firmas), que reemplaza la anterior |
| `aprobar` | `ACTA_APROBADA_JEFE` | `EN_REVISION_SUPERVISOR` | jefe | nada: completa una aprobación cuyo segundo paso falló |
| `rechazar` | `EN_REVISION_JEFE` / `EN_REVISION_SUPERVISOR` | `RECHAZADA` | jefe / supervisor | `motivo`; el del supervisor, deshabilitado sin `POLIZA_ROL_SUPERVISOR` |

- **EN_REVISION_SUPERVISOR** es el último estado: el supervisor no aprueba el acta (`aprobar` responde `409`); puede devolverla al abogado con `rechazar`, o el contrato continúa con el acta de inicio.

- **RECHAZADA** (observación del líder técnico, comentario 8039468603 de la #447): la póliza no vuelve a `ACTA_REGISTRADA`; se mantiene en `RECHAZADA` hasta que el abogado carga el acta corregida y firmada y la envía al jefe (`enviar-a-jefe` con `documento`; `registrar-acta` responde `409`). El envío registra el acta nueva, pasa a `EN_REVISION_JEFE` y desactiva la anterior; si falla el cambio de estado, desactiva el acta nueva y la póliza sigue en `RECHAZADA` con la anterior. `GET /polizas/estados` indica `requiere_documento: true` en `RECHAZADA` y `false` en `ACTA_REGISTRADA`. Editar la póliza o sus amparos en `RECHAZADA` no cambia el estado.
- **Supervisor deshabilitado:** sin `POLIZA_ROL_SUPERVISOR` el paso del supervisor está deshabilitado a propósito; se habilita en el siguiente sprint, con el rol y la validación por dependencia. `GET /polizas/estados` no ofrece sus acciones y `POST` responde `403` *La revisión del supervisor aún no está habilitada*. Lo demás funciona completo hasta `EN_REVISION_SUPERVISOR`.
- `POST /polizas`, `PUT /polizas/:id` y `/polizas/estados` exigen el encabezado `Authorization: Bearer <token>`; los roles se leen de WSO2 (`/userinfo`) y de `autenticacion_mid`. `usuario_rol` del body debe ser uno de los roles del usuario y `usuario_id` se guarda con cada estado y en el acta.
- **Despliegue:** el MID y `gestion_contractual_mf` salen juntos, con las variables `POLIZA_*` configuradas y las rutas `/polizas/estados` (GET y POST) en WSO2. Si sale solo el MID, el MF actual no envía `usuario_id` ni `usuario_rol` y Rectoría no puede registrar pólizas; si sale solo el MF, el MID no tiene `/polizas/estados`.
- Los estados se guardan en `estado_poliza` (el actual es el último activo). Los ids de los estados, el tipo de documento del acta y el rol del supervisor se leen de las variables `POLIZA_ESTADO_*_ID`, `POLIZA_TIPO_DOCUMENTO_ACTA_ID` y `POLIZA_ROL_SUPERVISOR` de cada ambiente. Si falta una, responde `500` con su nombre, salvo `POLIZA_ROL_SUPERVISOR`: sin ella el paso del supervisor está deshabilitado (`403`). `POLIZA_ESTADO_ACTA_APROBADA_SUPERVISOR_ID` ya no se usa: si está configurada, se ignora. Los estados y el tipo de documento del acta se crean en Parámetros con los scripts de `argo_documentacion` (`migrations/parametrics/estado-poliza/` y `migrations/parametrics/tipo-documento-acta-poliza/`), cuya verificación muestra el id de cada variable. `documento_contrato.tipo_documento_id` guarda el id de Parámetros (tipo 133, como la minuta con 6805), no el del gestor documental: el 176 es «Pólizas» en el gestor y «HECTOGRAMO» en Parámetros.
- **Supervisor principal:** es el supervisor activo del contrato con menor id en `supervisor_contrato` (el instructivo de usuario indica que el primero que se agrega es el principal). Su `documento` se compara, como texto sin espacios, con el que `autenticacion_mid` (`/token/userRol`) devuelve para el token; nunca con un dato del cuerpo. No es el principal o el token no trae documento: `403`; contrato sin supervisor activo o principal sin documento: `422`; falla del CRUD, WSO2 o `autenticacion_mid`: `502`. `GET /polizas/estados` ofrece sus acciones solo al principal y, si no puede verificarlo, responde con `aviso`.
- Cada acción de `GET /polizas/estados` trae `rol`: el valor que el cliente envía como `usuario_rol` (así el MF no copia los roles ni el del supervisor).
- **IDEXUD** no tiene el flujo: `POST` y `PUT /polizas` registran y editan sus pólizas (abogado de IDEXUD) sin estados, sin exigir 6817 ni las variables `POLIZA_*`; los eventos responden `422` y la consulta, `flujo: false`.
- **Pólizas anteriores sin estado:** si son de Rectoría y el contrato está en 6817, se toman como `POR_REGISTRAR_ACTA` (`estado.inferido: true`); si no, quedan sin estado, sin acciones y sin edición.
- `PUT /polizas/:id` solo en `POR_REGISTRAR_ACTA`, `ACTA_REGISTRADA` y `RECHAZADA` (`409` en los demás). No cambia el contrato; la fecha de aprobación es la que digita el abogado. Responde `acta_desactualizada` en Rectoría.
- **Editar en `ACTA_REGISTRADA`** devuelve la póliza a `POR_REGISTRAR_ACTA` y desactiva el acta, porque el acta se armó con los datos anteriores (exige `usuario_id`). Orden: (1) estado `POR_REGISTRAR_ACTA`; (2) `PUT` de la póliza; (3) desactivar las actas. Si falla (1), nada cambia; si falla (2), se desactiva el estado nuevo y la póliza sigue en `ACTA_REGISTRADA` sin la edición (si tampoco se puede, queda en `POR_REGISTRAR_ACTA` sin la edición y se informa); si falla (3), responde `200` con `actas_sin_desactivar`. Nunca quedan datos editados con la póliza en `ACTA_REGISTRADA`.
- Orden de escrituras: acta nueva → estado → desactivar actas anteriores → estado siguiente. Si falla el estado, se desactiva el acta nueva; si falla desactivar las anteriores, responde `201` con `actas_sin_desactivar`; si falla `EN_REVISION_SUPERVISOR`, responde `502` con la póliza en `ACTA_APROBADA_JEFE` y repetir `aprobar` completa solo ese paso. La póliza nunca queda en revisión sin acta. En `POST /polizas`, si no se registra `POR_REGISTRAR_ACTA`, la póliza se desactiva (borrado lógico).
- **Amparos de la póliza:** `POST`, `PUT` y `DELETE /amparos-polizas` responden `409` y no escriben nada si alguna póliza afectada es de Rectoría y no está en `POR_REGISTRAR_ACTA` ni `RECHAZADA` (en `ACTA_REGISTRADA` tampoco: el acta cargada ya tiene los amparos; para cambiarlos se edita la póliza). El MID consulta lo guardado, no confía en el cuerpo: en `POST` valida las pólizas de todos los amparos del lote antes de crear ninguno; en `PUT` la póliza donde está hoy el amparo y la que llega en `poliza_id`, así no se mueve un amparo hacia una póliza bloqueada ni se saca de ella; en `DELETE` la póliza del amparo guardado. Si no puede consultar el amparo, la póliza, su contrato o su estado responde `502` y no escribe. Siguen como antes los amparos sin póliza, las pólizas de IDEXUD, las de Rectoría sin estado con el contrato fuera de 6817 y las que no existen o están inactivas (el CRUD responde). Lo hace `BloqueoAmparosPolizaGuard`.
- **Limitación:** la regla está en el MID. Quien escriba directo en `gestion_contractual_crud` (`/v1/amparos-polizas`) todavía puede cambiar los amparos de una póliza en revisión o aprobada; cerrarlo exige una regla en el CRUD o que solo el MID tenga acceso a esas rutas.
- **Token y 401 del CRUD (#439):** todas las llamadas del flujo al CRUD (pólizas, estados, actas, amparos, supervisores, contrato y estado del contrato) llevan el `Authorization` recibido, también la lectura del guard de amparos y las escrituras que deshacen una falla. Si el CRUD responde 401 antes de escribir, el MID responde `401` y nada cambia. Si lo responde a mitad de una operación, se deshace lo hecho como en una falla y el `401` dice cómo quedó, en `Message` y en `Data` (p. ej. *…: la póliza se desactivó y no quedó registrada*). Si el segundo estado de `aprobar` recibe 401, la póliza queda en `ACTA_APROBADA_JEFE` y repetir `aprobar` lo completa, igual que con un `502`. Si lo que deshace también recibe 401, el mensaje dice qué quedó sin deshacer. El token no se escribe en logs ni en respuestas. Pruebas: `test/polizas-token.nock-e2e-spec.ts`.
- Códigos: `400` cuerpo inválido, `401` token (sesión o `gestion_contractual_crud`), `403` rol, unidad, no es el supervisor principal o paso del supervisor deshabilitado, `404` póliza o contrato inexistente, `409` transición no permitida, repetida o fuera de turno, `enviar-a-jefe` sin acta activa o `PUT` en un estado no editable, `422` contrato fuera de 6817, unidad sin el flujo o contrato sin supervisor principal con documento, `500` configuración incompleta, `502` falla de un servicio externo.

## Estado CI

El pipeline definido en .drone.yml ejecuta las etapas install_dependencies y build sobre la imagen node:24-slim.

## Parámetros con caché

Intermediario entre los consumidores del MID y `parametros_crud`. Entrega los parámetros agrupados por tipo y los guarda en una caché en memoria, para no consultar el CRUD en cada petición.

| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/parametros?ids=137,141` | Retorna los parámetros de los tipos indicados, agrupados por id de tipo |
| DELETE | `/parametros` | Limpia toda la caché de parámetros |

Depende de la variable de entorno `PARAMETROS_CRUD_SERVICE`.

### GET /parametros

- `ids` (query, obligatorio): ids de tipo de parámetro separados por coma, por ejemplo `137,141`. Se ignoran los espacios y las comas vacías.
- Por cada tipo se consulta `parametro?query=TipoParametroId.Id:<id>&fields=Id,Nombre,Descripcion,CodigoAbreviacion,Activo,ParametroPadreId&limit=0`. Se devuelven activos e inactivos.

Respuestas:

- `200`: `Data` es un objeto cuya llave es el id de tipo y cuyo valor es la lista de parámetros. Un tipo sin registros llega como `[]`.
- `400`: falta `ids`, viene vacío o contiene valores no numéricos. No se consulta el CRUD.
- `500`: falló la consulta a `parametros_crud` después de los reintentos. La respuesta no incluye el detalle del error, que solo queda en el log del servidor.

Ejemplo de respuesta `200`:

```json
{
  "Success": true,
  "Status": 200,
  "Message": "Parametros consultados exitosamente",
  "Data": {
    "137": [
      { "Id": 6620, "Nombre": "Por suscribir", "Descripcion": "", "CodigoAbreviacion": "PSU", "Activo": true, "ParametroPadreId": null }
    ],
    "141": [
      { "Id": 6630, "Nombre": "Borrador", "Descripcion": "", "CodigoAbreviacion": "BOR", "Activo": true, "ParametroPadreId": { "Id": 6620 } }
    ]
  }
}
```

Ejemplo de respuesta `400` (la de `500` tiene la misma forma, con `Status: 500`):

```json
{
  "Success": false,
  "Status": 400,
  "Message": "El parámetro ids es obligatorio y debe contener IDs numéricos separados por coma",
  "Data": null
}
```

### DELETE /parametros

Vacía toda la caché y responde `200` cuando la limpieza termina. Sirve para refrescar los datos después de modificar parámetros en el CRUD sin esperar a que venza el TTL. Responde `500` si no se pudo limpiar.

### Funcionamiento de la caché

- `CacheModule` de NestJS, registrado de forma global en `app.module.ts`, con el almacén en memoria del proceso (sin Redis).
- TTL de **4 horas** (`14400000` ms) por entrada.
- Una llave por tipo de parámetro: la llave es el id del tipo y el valor contiene sus parámetros indexados por `Id`.
- Solo se consultan al CRUD los tipos que no están en caché, en paralelo. Si todos están en caché, no se hace ninguna petición.
- No se guardan en caché las respuestas con error (`Success: false` o sin `Data`) ni las vacías. Los elementos sin `Id`, como el `[{}]` que devuelve el CRUD cuando un tipo no tiene registros, se descartan.
- Cada consulta al CRUD tiene un timeout de **5 s** y se reintenta **3 veces** con backoff (1, 2 y 4 s) ante fallas de red o timeout.
- La caché es por instancia: cada réplica del MID tiene la suya.

### Consumidores de `ParametroService`

| Módulo | Tipos de parámetro | Estado |
|--------|--------------------|--------|
| `contrato-general` | Los 17 tipos del contrato (111–127, 132, 137, 146) | Consume `ParametroService` |
| `estados` | 137 (estados generales) y 141 (estados internos) | Consume `ParametroService` |
| `amparos-contratos` | 118 (amparos) | Pendiente: sigue consultando `PARAMETROS_CRUD_SERVICE` directamente. Se migrará cuando se resuelva el PR #23 |

Los módulos que usan el servicio importan `ParametroModule`, así comparten la misma caché.

### Requisitos y pruebas

El proyecto usa pnpm 12.4.1 (`packageManager` en `package.json`), que requiere **Node 24**. Con Node 20, `corepack` no puede iniciar esa versión de pnpm. Si no hay Node 24 disponible, se puede usar `npx -y pnpm@12.4.1` en lugar de `pnpm`.

```shell
# Pruebas unitarias (incluye parametro.service, parametro.controller, estados.service y contrato-general.service)
pnpm test

# Cobertura
pnpm test:cov

# Pruebas e2e. app.e2e-spec.ts levanta el AppModule completo y necesita las variables ENDP_* definidas
# (en .env o en el entorno); no hace llamadas a los servicios externos.
pnpm test:e2e
```

Pruebas e2e de parámetros y estados:

| Suite | Qué valida |
|-------|------------|
| `test/parametros.e2e-spec.ts` | `GET /parametros` y `DELETE /parametros` de punta a punta: respuesta `200` con `ParametroPadreId`, campos y filtros enviados al CRUD, uso de la caché (solo se consultan los tipos que faltan), limpieza con `DELETE`, `[{}]` no se guarda en caché, `400` por `ids` inválidos, reintento ante un fallo, `500` sin exponer el error y respuestas con `Success: false` sin guardar en caché |
| `test/estados.e2e-spec.ts` | `GET /estados` de punta a punta: respuesta igual a la de `develop` (nombres resueltos, ids inexistentes y `null` conservados), tipos 137 y 141 tomados de la caché en la segunda petición, filtros y paginación reenviados al CRUD, consulta a terceros solo para estados con usuario y `500` si `parametros_crud` no responde |

Estas suites levantan los módulos reales del MID y simulan `parametros_crud`, `gestion_contractual_crud` y `terceros_crud` con un servidor HTTP local dentro de la propia prueba (`test/utils/crud-simulado.ts`). No requieren VPN ni servicios externos; asignan sus propias variables `ENDP_*`. Los casos de `500` tardan unos 7 s cada uno por los reintentos con backoff.

## Licencia

This file is part of gestion_contractual_mid.

gestion_contractual_mid is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

gestion_contractual_mid is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details.

You should have received a copy of the GNU General Public License along with sga_mid. If not, see https://www.gnu.org/licenses/.
