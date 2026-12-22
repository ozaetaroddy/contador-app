# Contratos de API — Fase 3 (backend)

Documento de referencia para el frontend y para pruebas de integración. Cubre los módulos incorporados/cerrados en la Fase 3:

- Notas de débito (`/api/debit-notes`)
- Guías de remisión (`/api/remission-guides`)
- Edición de facturas con resincronización contable (`PUT /api/invoices/:id`)

## Convenciones generales

### Base y autenticación

- Base local: `http://localhost:4000/api` (según `PORT`).
- Todas las rutas de este documento requieren `Authorization: Bearer <token>` y contexto de empresa.
- Empresa activa: enviar el header `X-Company-Id: <ObjectId>`. También se acepta `?companyId=` o `body.companyId` como respaldo, pero el header es el mecanismo recomendado.
- Formato de intercambio: JSON UTF-8. Fechas en ISO 8601.
- Descargas: XML (`application/xml`) y RIDE (`application/pdf`) se devuelven como binario/archivo adjunto.

### Roles

Roles de empresa: `owner`, `admin`, `accountant`, `assistant`. El `owner` siempre pasa las verificaciones de rol.

| Operación | Roles permitidos |
| --- | --- |
| Lectura, XML, RIDE, `check-sri`, `HEAD` | Cualquier miembro de la empresa con acceso vigente |
| Crear, actualizar, emitir, anular | `admin`, `accountant` (y `owner`) |
| Eliminar físicamente | Solo `admin` (y `owner`) |

### Formato común de errores

Los errores se devuelven con `{ "message": "...", "code": "OPCIONAL" }` (no todos los errores de validación incluyen `code`).

Códigos transversales frecuentes:

- `400` `INVALID_ID`: `:id` no es un ObjectId válido.
- `400` `MISSING_COMPANY`: falta el contexto de empresa.
- `400` `INVALID_COMPANY_ID`: el companyId enviado no es un ObjectId válido.
- `401` `TOKEN_REVOKED`: token inválido tras cambio de contraseña (`passwordChangedAt`).
- `403` `NOT_A_MEMBER`: el usuario no pertenece a la empresa.
- `403` `COMPANY_DISABLED`: empresa desactivada.
- `404` `COMPANY_NOT_FOUND`: empresa inexistente.
- `429` `RATE_LIMIT_EMIT` / `RATE_LIMIT_CANCEL`: límites de emisión/anulación.

Rate limits por IP (las rutas de emisión/anulación): emisión `20/hora` (los usuarios con rol global `admin` no se limitan en emisión); anulaciones `100/hora`.

### Estados SRI

Ambos documentos comparten los estados:

`pending` → `sent` → `authorized` | `returned` | `error`; y `cancelled` para anulados internamente.

- `sent` reciente (< 10 minutos): no se puede reenviar (`409`) ni editar (`400` con `*_SENT`), anular (`409`) o eliminar (`409`).
- `sent` atascado (> 10 minutos): se permite reintentar la emisión (`POST /:id/emit`); editar, anular y eliminar siguen bloqueados hasta conocer la respuesta del SRI (o reintentar).
- Un error técnico de comunicación con el SRI deja el documento en `error` (HTTP `502`) y permite reintentar.
- `GET /` valida `from`/`to`: una fecha inválida o un rango con `from > to` responde `400` con `message`.

---

## 1. Notas de débito

### Resumen de endpoints

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/debit-notes` | Listar con filtros y paginación |
| `HEAD` | `/api/debit-notes/:id` | Verificar existencia (`200`/`404`) |
| `GET` | `/api/debit-notes/:id` | Detalle con `contact` e `invoice` populados |
| `GET` | `/api/debit-notes/:id/xml` | Descargar XML firmado |
| `GET` | `/api/debit-notes/:id/ride` | Descargar RIDE (PDF) |
| `GET` | `/api/debit-notes/:id/check-sri` | Consultar estado local del comprobante |
| `POST` | `/api/debit-notes` | Crear nota en borrador/pendiente |
| `PUT` | `/api/debit-notes/:id` | Editar nota no emitida |
| `POST` | `/api/debit-notes/:id/emit` | Firmar y enviar al SRI |
| `POST` | `/api/debit-notes/:id/cancel` | Anulación interna (soft delete) |
| `DELETE` | `/api/debit-notes/:id` | Eliminación física (solo admin) |

### `POST /api/debit-notes`

Crea una nota de débito sobre una factura de venta de la misma empresa.

Body:

```json
{
  "invoice": "<ObjectId factura>",
  "reason": "intereses",
  "reasonDetail": "",
  "date": "2026-12-20",
  "items": [
    {
      "product": "<ObjectId opcional>",
      "productCode": "P-001",
      "description": "Interés por mora",
      "quantity": 1,
      "unitPrice": 10,
      "discount": 0,
      "taxRate": 15
    }
  ]
}
```

Campos:

- `invoice` (requerido): factura de tipo `sale`, no anulada y no eliminada. Se permite crear aunque la factura aún no tenga `numeroAutorizacion` (se registra advertencia en logs; la emisión SRI sí exige número de factura con formato `000-000-000000000`).
- `reason` (requerido): `intereses` | `recargo` | `ajuste` | `otros`.
- `reasonDetail`: obligatorio si `reason = "otros"` (máx. 500). Se usa como motivo SRI.
- `date`: opcional; por defecto fecha actual.
- `items` (requerido, 1–200): `description`, `quantity > 0`, `unitPrice >= 0`, `discount >= 0` (no puede exceder la línea), `taxRate` 0–100 (default 15).
- El total debe ser mayor a cero.

Respuesta `201`: documento creado con `contact` e `invoice` populados de forma parcial (`contact`: name/tradeName/taxId/taxType; `invoice`: number/total/date). Campos calculados por el modelo: `subtotal`, `discountTotal`, `taxTotal`, `total`, `motivoSRI`, `periodoFiscal`, `number` (secuencial `NOTA_DEBITO`, formato `EEE-PPP-#########`), `sequence`.

El documento creado se enlaza en `Invoice.debitNotes`.

Errores de negocio destacados:

- `400` `REASON_DETAIL_REQUIRED` si `reason=otros` sin detalle.
- `400` `INVOICE_NOT_SALE` si la factura es de compra.
- `400` `INVOICE_CANCELLED` si la factura está cancelada.
- `404` factura no encontrada en la empresa.

### `GET /api/debit-notes`

Query params:

- `sriStatus`: `pending|sent|authorized|returned|error|cancelled`.
- `from`, `to`: rango de fechas sobre `date` (ISO 8601). Fecha inválida o `from > to` → `400`.
- `contact`, `invoice`: ObjectId; si no son válidos → `400`.
- `includeDeleted`: `true` o `1` incluye anuladas/eliminadas; por defecto se excluyen (cualquier otro valor como `0` o `false` excluye).
- `page` (default 1), `limit` (default 20, máx. 100).

Respuesta:

```json
{
  "data": [],
  "total": 0,
  "page": 1,
  "limit": 20,
  "pages": 0
}
```

### `GET /api/debit-notes/:id`

Devuelve el documento con `contact` e `invoice` populados completos. No devuelve `xmlFirmado` (secreto). Las notas anuladas (`deletedAt`) responden `404`.

### `PUT /api/debit-notes/:id`

Permitido solo si `sriStatus` es `pending`, `error` o `returned`. Bloqueado para `authorized` (`400` `DEBIT_NOTE_AUTHORIZED`), `sent` (`400` `DEBIT_NOTE_SENT`) y `cancelled` (`400` `DEBIT_NOTE_CANCELLED`).

Body (al menos un campo):

```json
{
  "reason": "ajuste",
  "reasonDetail": "",
  "date": "2026-12-21",
  "items": [ /* igual que en creación */ ]
}
```

Los totales se recalculan en el modelo. La factura asociada no se puede cambiar.

### `POST /api/debit-notes/:id/emit`

Sin body. Requisitos:

- Certificado de la empresa configurado (`certificado.p12Encrypted`).
- Contacto con `taxId`/tipo de identificación (se combina `contact` con `buyerSnapshot`).
- `invoiceNumber` con formato `^\d{3}-\d{3}-\d{9}$`.
- La nota no debe estar autorizada, cancelada ni en `sent` reciente.

Comportamiento:

1. Marca `sriStatus = "sent"` y guarda `sentToSRIAt`.
2. Llama al SRI (nota de débito, documento modificado `01`).
3. Si el SRI autoriza: `sriStatus = "authorized"`, guarda `claveAcceso`, `numeroAutorizacion`, `xmlFirmado`, `authorizedAt`.
4. Si el SRI devuelve otro estado: `sriStatus = "returned"` y guarda `sriMessages`.
5. Si hay fallo técnico: `sriStatus = "error"`, `sriMessages` con `codigo: "TECH"` y HTTP `502`; si el error trae `claveAcceso`, se conserva.

Respuesta `200` (autorizado o devuelto):

```json
{
  "estado": "AUTORIZADO",
  "claveAcceso": "49 dígitos",
  "numeroAutorizacion": "49 dígitos o null",
  "mensajes": [],
  "sriStatus": "authorized",
  "accountingWarning": "opcional: solo si falló la contabilización"
}
```

Respuesta `502` (fallo técnico):

```json
{
  "message": "Error al comunicarse con el SRI. Se puede reintentar.",
  "detail": "detalle técnico",
  "sriStatus": "error"
}
```

Contabilidad automática al autorizar:

- Débito `1.1.03` Cuentas por cobrar por el total.
- Crédito `4.1.01` Ventas por la base (`subtotal - discountTotal`).
- Crédito `2.1.02` IVA débito fiscal por `taxTotal`.
- Si faltan cuentas del plan NIIF o falla la creación del asiento, la nota queda autorizada y la respuesta incluye `accountingWarning` (no se revierte la emisión SRI).

### `POST /api/debit-notes/:id/cancel`

Anulación interna (soft delete). Permitida para estados distintos de `authorized` y `sent`.

- `authorized` → `400` `DEBIT_NOTE_AUTHORIZED`.
- `sent` → `409` `DEBIT_NOTE_SENT`.
- Reversa el asiento contable si existe; si la reversión falla → `500` `ACCOUNTING_ERROR` y no cambia el estado.
- Asigna `deletedAt`, `deletedBy`, `sriStatus = "cancelled"`.

Respuesta `200`:

```json
{
  "message": "Nota de débito anulada correctamente",
  "number": "001-001-000000001",
  "sriStatus": "cancelled"
}
```

### `DELETE /api/debit-notes/:id`

Solo `admin`/`owner`. Bloqueada para `authorized` (`400`) y `sent` (`409`). Las anuladas previamente responden `404` (ya no tienen `deletedAt: null`).

- Reversa el asiento contable si existe (`500` `ACCOUNTING_ERROR` si falla).
- Elimina físicamente el documento y quita la referencia de `Invoice.debitNotes`.

Respuesta `200`: `{ "message": "Nota eliminada" }`.

### `GET /api/debit-notes/:id/xml`

- `400` si aún no tiene XML generado.
- `200` `application/xml` con `Content-Disposition: attachment`.

### `GET /api/debit-notes/:id/ride`

- Genera el PDF incluso si la nota está pendiente (marca de agua de estado).
- `200` `application/pdf` con `Content-Disposition: attachment`.

### `GET /api/debit-notes/:id/check-sri`

Consulta el estado local almacenado (no consulta la red del SRI):

```json
{
  "number": "001-001-000000001",
  "sriStatus": "authorized",
  "claveAcceso": "49 dígitos o null",
  "numeroAutorizacion": "49 dígitos o null",
  "authorizedAt": "fecha o null",
  "sentToSRIAt": "fecha o null",
  "sriMessages": [],
  "isAuthorized": true,
  "canRetry": false
}
```

---

## 2. Guías de remisión

### Resumen de endpoints

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/remission-guides` | Listar con filtros y paginación |
| `HEAD` | `/api/remission-guides/:id` | Verificar existencia (`200`/`404`) |
| `GET` | `/api/remission-guides/:id` | Detalle con `contact` e `invoiceRef.invoice` populados |
| `GET` | `/api/remission-guides/:id/xml` | Descargar XML firmado |
| `GET` | `/api/remission-guides/:id/ride` | Descargar RIDE (PDF) |
| `GET` | `/api/remission-guides/:id/check-sri` | Consultar estado local del comprobante |
| `POST` | `/api/remission-guides` | Crear guía en borrador/pendiente |
| `PUT` | `/api/remission-guides/:id` | Editar guía no emitida |
| `POST` | `/api/remission-guides/:id/emit` | Firmar y enviar al SRI |
| `POST` | `/api/remission-guides/:id/cancel` | Anulación interna (soft delete) |
| `DELETE` | `/api/remission-guides/:id` | Eliminación física (solo admin) |

### `POST /api/remission-guides`

Body:

```json
{
  "date": "2026-12-20",
  "contact": "<ObjectId destinatario>",
  "motivoTraslado": "01",
  "motivoTrasladoDescripcion": "",
  "fechaInicioTransporte": "2026-12-20T10:00:00.000Z",
  "fechaFinTransporte": "2026-12-21T10:00:00.000Z",
  "transportistaPropio": false,
  "transportista": {
    "tipoIdentificacion": "04",
    "ruc": "1710034065001",
    "razonSocial": "Transportes Prueba S.A.",
    "nombreComercial": "Transportes Prueba",
    "direccion": "Av. Transportista 1",
    "email": "transporte@example.com",
    "telefono": "0999999999",
    "placa": "ABC-123"
  },
  "vehiculo": {
    "placa": "ABC-123",
    "marca": "Chevrolet",
    "modelo": "NPR",
    "anio": 2024,
    "color": "Blanco",
    "tipo": "Camión",
    "numeroContenedor": ""
  },
  "ruta": {
    "puntoPartida": {
      "direccion": "Av. Partida 100, Quito",
      "establecimiento": "Matriz",
      "provincia": "17",
      "canton": "Quito"
    },
    "puntoLlegada": {
      "direccion": "Av. Llegada 200, Guayaquil",
      "establecimiento": "Bodega",
      "provincia": "09",
      "canton": "Guayaquil",
      "contacto": "Recepción",
      "telefono": "0988888888"
    }
  },
  "items": [
    {
      "product": "<ObjectId opcional>",
      "productCode": "P1",
      "description": "Caja de producto",
      "unit": "Unidad",
      "quantity": 2,
      "unitPrice": 5,
      "weight": 1.5,
      "lotNumber": "L-001",
      "expiryDate": "2027-01-01"
    }
  ],
  "invoice": "<ObjectId factura opcional>",
  "invoiceRef": {
    "invoice": "<ObjectId opcional>",
    "number": "001-001-000000001",
    "date": "2026-12-20",
    "numeroAutorizacion": "49 dígitos"
  },
  "documentoAduanero": {
    "tipo": "DAU",
    "numero": "123-456",
    "fecha": "2026-12-19",
    "regimen": "importacion"
  },
  "notes": "Observaciones visibles",
  "internalNotes": "Notas internas"
}
```

Reglas de negocio:

- `contact` debe existir, pertenecer a la empresa, no estar eliminado ni desactivado.
- `motivoTraslado`: `01` Venta, `02` Compra, `03` Traslado entre establecimientos, `04` Importación/Exportación, `05` Devolución, `06` Mantenimiento, `07` Garantía, `08` Otros.
- `motivoTraslado = "08"` exige `motivoTrasladoDescripcion`.
- `motivoTraslado = "04"` exige `documentoAduanero.numero`.
- `fechaFinTransporte` no puede ser anterior a `fechaInicioTransporte`.
- Transportista externo (`transportistaPropio = false`): exige `tipoIdentificacion` (`04`–`08`, default `04`), `ruc`, `razonSocial` y placa (en `vehiculo.placa` o `transportista.placa`).
- Transportista propio (`transportistaPropio = true`): completa `tipoIdentificacion = "04"`, `ruc` y `razonSocial` con los datos de la empresa si no se envían. La placa solo se exige al emitir.
- `ruta.puntoPartida.direccion` y `ruta.puntoLlegada.direccion` son obligatorias.
- `items` (1–500): `description`, `quantity > 0`; `unitPrice` default 0, `weight` default 0. El campo `total` enviado se ignora.
- Totales calculados en el modelo: `totalUnits = Σ quantity`, `totalWeight = Σ (weight × quantity)` (kg), `totalValue = Σ (quantity × unitPrice)`; cada ítem guarda `total = quantity × unitPrice`.
- `invoice` (ID) o `invoiceRef` (manual o con ID): si se envía un ID se resuelve la factura de la empresa (no cancelada/eliminada) y se toman `number`, `date` y `numeroAutorizacion` desde la factura. Si solo hay datos manuales en `invoiceRef`, se guardan tal cual.
- Si la guía referencia una factura por ID, se enlaza en `Invoice.remissionGuides`.

Respuesta `201`: guía creada con `contact` e `invoiceRef.invoice` populados de forma parcial. Errores de validación de negocio devuelven `400` con `message`.

### `GET /api/remission-guides`

Query params soportados:

- `sriStatus`, `from`, `to` (fecha inválida o `from > to` → `400`), `contact`, `invoice`, `includeDeleted` (`true` o `1`; por defecto se excluyen las anuladas), `page` (default 1), `limit` (default 20, máx. 100).

Respuesta paginada con la misma forma que notas de débito: `{ data, total, page, limit, pages }`.

### `GET /api/remission-guides/:id`

Devuelve la guía con `contact` e `invoiceRef.invoice` populados completos. No devuelve `xmlFirmado`. Las guías anuladas responden `404`.

### `PUT /api/remission-guides/:id`

Permitido solo en estados `pending`, `error` o `returned`. Bloqueado:

- `authorized` → `400` `REMISSION_GUIDE_AUTHORIZED`
- `sent` → `400` `REMISSION_GUIDE_SENT`
- `cancelled` → `400` `REMISSION_GUIDE_CANCELLED`

Body: subconjunto de los campos de creación (al menos uno). Se revalidan de forma combinada las reglas de negocio con los valores existentes.

- Si se cambia `contact`, se actualiza `buyerSnapshot`.
- Si se cambia o elimina la referencia de factura (`invoice` / `invoiceRef`), los enlaces en `Invoice.remissionGuides` se actualizan **después** de guardar la guía correctamente. Para quitar la referencia enviar `{ "invoice": null, "invoiceRef": null }`.
- Los totales se recalculan al guardar.

Respuesta `200`: guía actualizada con poblados parciales.

### `POST /api/remission-guides/:id/emit`

Sin body. Requisitos y validaciones al emitir:

- Certificado de empresa configurado.
- Guía no cancelada; `sriStatus = "sent"` reciente devuelve `409`.
- Contacto/destinatario con `taxId`.
- `dirPartida` presente; direcciones de partida/llegada de hasta 300 caracteres.
- Transportista con `ruc`, `razonSocial`, `tipoIdentificacion` en `04`–`08` y `placa`.
- `motivoTraslado = "08"` con descripción.
- Si hay número de factura de sustento: formato `000-000-000000000`. Si hay `numeroAutorizacion`: solo dígitos, 10–49 caracteres.
- La placa del transportista propio también es obligatoria al emitir.

Payload SRI construido (SDK `emitirGuiaRemision`):

- `dirPartida`, `razonSocialTransportista`, `tipoIdentificacionTransportista`, `rucTransportista`.
- `fechaIniTransporte`, `fechaFinTransporte` en `dd/mm/yyyy`.
- `placa`.
- `destinatarios[0]`: `identificacionDestinatario`, `razonSocialDestinatario`, `dirDestinatario`, `motivoTraslado` (texto descriptivo; para `01` = "Venta", etc.; para `08` usa la descripción), `detalles[]` (`codigoPrincipal` máx. 25, `descripcion`, `cantidad`).
- `ruta` opcional: se arma con `puntoPartida.establecimiento` y `puntoLlegada.establecimiento` separados por `" - "` (máx. 300).
- Documento de sustento si hay número de factura: `codDocSustento: "01"`, `numDocSustento`, `numAutDocSustento` (si existe) y `fechaEmisionDocSustento` (`dd/mm/yyyy`).

Comportamiento de estados idéntico a notas de débito (incluye reintento tras `sent` > 10 min y `502` con estado `error` ante fallo técnico, preservando `claveAcceso` si viene en el error).

Respuesta `200`:

```json
{
  "estado": "AUTORIZADO",
  "claveAcceso": "49 dígitos",
  "numeroAutorizacion": "49 dígitos o null",
  "mensajes": [],
  "sriStatus": "authorized"
}
```

Nota de diseño: la guía de remisión no genera asiento contable ni movimiento de inventario automático al autorizarse.

### `POST /api/remission-guides/:id/cancel`

Anulación interna (soft delete). Bloqueada para `authorized` (`400` `REMISSION_GUIDE_AUTHORIZED`) y `sent` (`409` `REMISSION_GUIDE_SENT`).

- Asigna `deletedAt`, `deletedBy`, `sriStatus = "cancelled"`.

Respuesta `200`: `{ "message": "Guía de remisión anulada correctamente", "number": "...", "sriStatus": "cancelled" }`.

### `DELETE /api/remission-guides/:id`

Solo `admin`/`owner`. Bloqueada para `authorized` (`400` `REMISSION_GUIDE_AUTHORIZED`) y `sent` (`409` `REMISSION_GUIDE_SENT`). Las anuladas previamente responden `404`.

- Elimina físicamente la guía y quita la referencia de `Invoice.remissionGuides` si estaba enlazada.

Respuesta `200`: `{ "message": "Guía eliminada" }`.

### `GET /api/remission-guides/:id/xml` y `GET /api/remission-guides/:id/ride`

Mismas reglas que notas de débito: XML `400` si no existe; RIDE PDF disponible siempre, con marca de agua según estado.

### `GET /api/remission-guides/:id/check-sri`

Mismo contrato que notas de débito (`number`, `sriStatus`, `claveAcceso`, `numeroAutorizacion`, `authorizedAt`, `sentToSRIAt`, `sriMessages`, `isAuthorized`, `canRetry`). Consulta el estado local, no la red del SRI.

---

## 3. `PUT /api/invoices/:id` — edición con resincronización contable

Roles: `admin`, `accountant` (`owner` incluido).

Estados editables: la factura no debe estar `sriStatus = "authorized"`, `sriStatus = "sent"` ni `status = "cancelled"`:

- `400` `INVOICE_AUTHORIZED`
- `400` `INVOICE_SENT`
- `400` `INVOICE_CANCELLED`

Body (`updateSchema`, al menos un campo): `date`, `dueDate`, `items`, `paymentMethod`, `paymentTerms`, `notes`, `internalNotes`, `tags`, `deliveryDate`, `shippingAddress`, `codSustento`, `tipoComprobante`.

Reglas:

- En facturas de compra no se pueden modificar `items` (`400` `PURCHASE_ITEMS_LOCKED`).
- Si se envían `items`, se valida coherencia, se aplica el delta de stock de forma atómica con rollback si falla el guardado y se recalculan totales.
- `dueDate` no puede ser anterior a `date`.
- Tras guardar la factura se invoca `accounting.syncEntryForInvoice`:
  - Si no existía asiento y hay total > 0, lo crea.
  - Si el asiento existente coincide con monto/fecha/cuenta de contrapartida, no lo duplica.
  - Si cambió, anula el asiento anterior (con reversión) y crea uno nuevo.
  - Si faltan cuentas NIIF, lanza error y se conserva el asiento anterior.
  - Si falla la creación del nuevo asiento, intenta restaurar el asiento previo.
- Un error contable no revierte la factura ni el stock: la respuesta `200` incluye `accountingWarning` con el detalle. Si la sincronización fue exitosa, el campo no aparece.

Respuesta `200`: factura actualizada con `contact` populado y, opcionalmente, `accountingWarning`:

```json
{
  "_id": "...",
  "number": "001-001-000000001",
  "paymentMethod": "cash",
  "subtotal": 150,
  "taxTotal": 22.5,
  "total": 172.5,
  "accountingWarning": "No se pudo actualizar el asiento de ...: faltan cuentas contables en el plan NIIF"
}
```

---

## 4. Pruebas automatizadas

Ejecutar en `backend/`:

```bash
npm test
```

- Runner: `node --test` con `mongodb-memory-server` (no requiere MongoDB local).
- Archivos: `tests/*.test.js` (stock, contabilidad, autenticación/banco/reportes, notas de débito, guías de remisión, resincronización contable en `PUT` de facturas).
- Verificaciones incluidas: atomicidad/rollback de stock, revocación de tokens, conciliación bancaria parcial, Excel con `allowEmpty`, utilidades de impuestos SRI, esquema de ítems de nota de crédito, ausencia de índices duplicados, flujos SRI simulados para notas de débito y guías de remisión, RIDE/XML, reglas de estado y consistencia de enlaces con facturas.

## 5. Limitaciones conocidas

- `GET /:id/check-sri` en notas de débito, guías de remisión y notas de crédito consulta el estado local persistido; no realiza una consulta de red al SRI.
- En guías de remisión no hay efecto automático de inventario ni contable (por diseño del modelo actual).
- MongoDB puede ejecutarse en modo standalone: las operaciones que abarcan varios documentos usan actualizaciones atómicas y compensaciones, no transacciones multi-documento.
- En anulaciones/eliminaciones, si la reversión contable tiene éxito pero falla el guardado/borrado final, no existe compensación automática del asiento ya reversado (limitación heredada).
- El plan de cuentas NIIF debe estar cargado para que la contabilización automática no genere `accountingWarning`.
