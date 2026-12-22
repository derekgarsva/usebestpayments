# UseBestPayments (UBP)

Motor de evidencia y conciliación de pagos para Pago Móvil venezolano.

> El teléfono es un sensor. UBP es el cerebro.

## Qué contiene este repo

| Carpeta | Qué es |
|---|---|
| `apps/android` | Agente Android (`NotificationListenerService`) que corre en el teléfono del comerciante |
| `apps/api` | API de UBP: ingesta de eventos, intenciones de pago, conciliación y auditoría |
| `packages/core` | Tipos de dominio y reglas de matching compartidas |
| `packages/bank-parsers` | Parsers versionados por banco |
| `docs` | Decisiones de arquitectura y backlog |

## Estado

Etapa de spike. El primer objetivo es capturar notificaciones reales de Banesco, Banco de Venezuela y Banco Venezolano de Crédito (Ubi) y decidir qué puede verificar el motor con seguridad.

## API de prueba (dev)

```bash
cd apps/api
npm install
npm run dev
```

- `GET  /health`
- `POST /v1/dev-events` - recibe eventos firmados del bot (`x-device-id`, `x-timestamp`, `x-signature`)
- `GET  /v1/dev-events?limit=50` - últimos eventos recibidos

La firma es HMAC-SHA256 de `${timestamp}.${body}` con el secreto de desarrollo (`DEV_HMAC_SECRET`, por defecto `ubp-dev-secret`).

## Bot Android

Requiere JDK 17 + Android SDK. El APK de debug se compila en GitHub Actions (`.github/workflows/android-apk.yml`) o abriendo `apps/android` en Android Studio.

Pasos en el teléfono: instalar el APK → conceder acceso a notificaciones → configurar la URL del API (por ejemplo `http://192.168.1.10:8787`) → recibir un pago → ver el evento en la app y en el API.

## Documentación

- [Arquitectura](docs/architecture.md)
- [Backlog](docs/backlog.md)
