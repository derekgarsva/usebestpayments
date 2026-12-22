# Arquitectura de UBP

## Principio central

**El teléfono es un sensor; UBP es el cerebro.** El bot captura y envía evidencia firmada. La decisión de confirmar un pago vive en el servidor, que conoce las intenciones abiertas, aplica reglas y deja auditoría.

## Axiomas

1. El movimiento existe en el banco: es la única fuente de verdad última.
2. Solo hay tres canales para saberlo: canal oficial del banco (API/extracto), un dispositivo autorizado que vea el aviso (notificación/SMS), o el comprobante del comprador (no confiable por sí solo).
3. El comprador puede mentir.
4. El dispositivo puede fallar o ser manipulado.
5. Los fondos no pasan por UBP: solo pasan datos. Nunca custodia, nunca movimiento de dinero.
6. Toda confirmación automática es una inferencia con evidencia, salvo la consulta directa al banco.

## Componentes

```
Sensor (Android / iOS / conector / extracto)
        │  evento firmado
        ▼
UBP API ──► Registro de evidencia (inmutable, hasheada)
        │
        ▼
Motor de conciliación ──► match contra intención
        │
        ▼
Decisión T1 / T2 / T3 ──► auditoría
        │
        ▼
Webhook firmado ──► UBW (pedido pagado, stock descontado)
```

- **payment_intent:** pedido, monto esperado, moneda, código corto, cuenta destino, expiración. El monto en bolívares se fija al crearla.
- **evidence:** captura cruda + metadatos (fuente, dispositivo, parser, fecha). Append-only.
- **match:** evidencia ↔ intención, reglas aplicadas y score.
- **decision:** `confirmed` / `review` / `rejected`, con actor (auto o humano).
- **audit_log:** todo lo anterior, reconstruible.

## Matriz de confianza

| Nivel | Cuándo | Efecto |
|---|---|---|
| T1 | Cuenta destino correcta + monto exacto + código/referencia + fuente confiable + ventana válida + sin duplicado | Confirmación automática |
| T2 | Coincidencia parcial, fuente débil, ambigüedad entre pedidos | Cola de revisión |
| T3 | Incompatible, saliente, monto incorrecto, duplicado, fuera de ventana | Rechazo |

Nunca se libera mercancía por una captura aislada.

## Enrolamiento de dispositivos

1. El comerciante instala el APK y escanea el QR del panel (o pega el token de un solo uso).
2. La app genera un par de llaves en el Android Keystore; la privada no sale del teléfono.
3. Registra la llave pública + `device_id` en UBP, atada a la tienda.
4. Cada evento va firmado con timestamp y nonce; UBP verifica firma, replay y duplicados.

Un teléfono por tienda al inicio; el modelo de datos admite N dispositivos por tienda.

## Integración con UBW

- UBW es dueño de tiendas, pedidos, inventario y suscripciones.
- UBP es dueño de pagos, evidencia y conciliación.
- UBW llama a UBP por API y recibe confirmaciones por webhook firmado, idempotente.
- UBW no guarda credenciales de proveedores de pago ni opera checkout.

## Límites técnicos (iOS)

Atajos de iOS no puede leer notificaciones de otras apps. Vías posibles: SMS/email reenviados por Atajos (si el banco los envía), conector bancario, o un Android auxiliar. No se promete compatibilidad sin prueba.

## Dominios y producto

- `usebestwebsite.com` - UBW. La landing y documentación de UBP pueden vivir en `/ubp`.
- `usebestpayments.com` - UBP como producto: panel, enlaces de pago y API.
- Precios UBP: $30 instalación + $9/mes o $70/año. Incluido en la suscripción de UBW.

## Decisiones abiertas

- Nombre y estructura definitiva de los paquetes compartidos.
- Stack del panel.
- Mecanismo iOS.
- Modelo de tasa de cambio en la intención.
