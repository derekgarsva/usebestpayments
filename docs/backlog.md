# Backlog consolidado

Estado real: UBW tiene base operativa y de suscripciones; UBP está convirtiéndose de arquitectura acordada en producto.

## Pista 1 - Sensor (bot Android)

- [ ] App mínima: `NotificationListenerService`, captura cruda, pantalla de debug.
- [ ] Cola offline persistente + envío firmado (HMAC) + heartbeat.
- [ ] Parsers versionados Banesco / BDV / BVC (Ubi) con corpus real.
- [ ] Foreground service y supervivencia a reinicios / battery killers.
- [ ] Enrolamiento por QR / token de un solo uso + Keystore.

## Pista 2 - Motor (UBP API)

- [ ] Modelo de datos: `payment_intent`, `evidence`, `match`, `decision`, `audit`.
- [ ] Ingesta idempotente de eventos firmados.
- [ ] Motor de matching con matriz T1 / T2 / T3.
- [ ] Detección de duplicados, salientes, monto incorrecto, referencia repetida, fuera de ventana.
- [ ] Webhooks firmados de salida + reintentos.

## Pista 3 - Producto

- [ ] Panel UBP: dispositivos, transacciones, revisión T2.
- [ ] Integración UBW: `/t/{slug}/ubp/:pedido`, `/admin/ubp`, RPC `ubp_aplicar_webhook_pedido`.
- [ ] Landing y docs en `usebestpayments.com` / `usebestwebsite.com/ubp`.
- [ ] iOS: prueba de concepto documentada (Atajos SMS/email o conector).
- [ ] Modelo comercial: $30 + $9/mes o $70/año; incluido en UBW.

## Pista 0 - Cierre de UBW

- [ ] Merge PR #30.
- [ ] Backup externo + restauración aislada.
- [ ] Reconciliación de migraciones (producción 18 / main 19 / rama 23).
- [ ] Política de gracia de 3 días desplegada.
- [ ] Auth leaked-password protection + revisión RPC/RLS.
- [ ] Retiro del cron obsoleto `cancelar_pedidos_vencidos()`.
- [ ] QA end-to-end con tienda piloto.
- [ ] Dominio `usebestwebsite.com` + legal/soporte.

## Primer entregable

Flujo completo mínimo: notificación bancaria real → evento firmado → endpoint de prueba → decisión auditada → pedido actualizado.
