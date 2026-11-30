# Killa Moda – E-commerce de ropa en Azure

Proyecto Final del curso **Proyecto Servicios Cloud** (UTP).
Tienda online de moda (catálogo con talla, color, precio y stock + carrito y pedidos) desplegada en **Microsoft Azure** con IaC, contenedores, CI/CD, seguridad y alta disponibilidad.

## Arquitectura
Usuario → **HTTPS** → Azure Container Apps (entorno con zonas de disponibilidad)
→ frontend Nginx (público) → backend Node.js (interno) → Azure Database for PostgreSQL (subred privada).

Servicios: Virtual Network + NSG, Azure Container Registry, Key Vault, Managed Identities, Log Analytics, GitHub Actions (OIDC), Terraform.

## Estructura
| Carpeta | Contenido |
|---|---|
| `frontend/` | Página web (HTML/CSS/JS) servida por Nginx |
| `backend/` | API REST Node.js/Express + `sql/init.sql` |
| `terraform/` | Infraestructura como código (Azure) |
| `.github/workflows/` | Pipeline CI/CD |
| `docs/` | Diagramas e informe |

## Funcionalidades
- **Cuentas con roles (CLIENTE / ADMIN):** registro e inicio de sesión con correo y contraseña. Contraseñas con hash **scrypt**, sesiones firmadas (HMAC-SHA256) y bloqueo tras 5 intentos fallidos.
- **Tienda:** catálogo por talla y color, carrito persistente y checkout con datos autocompletados desde la cuenta.
- **Pagos reales:**
  - **Tarjeta → Mercado Pago Checkout Pro.** El cliente paga en la página segura de Mercado Pago; el backend verifica el pago en la API (webhook + consulta) y valida el monto antes de marcar el pedido como pagado. La tienda nunca ve datos de tarjeta.
  - **Yape/Plin y transferencia:** el cliente registra su N° de operación y el administrador lo verifica.
  - **Contra entrega.**
- **Panel del cliente (`/cuenta.html`):** resumen, mis pedidos (barra de progreso, seguimiento, pagar, reportar pago, cancelar), mis datos y seguridad (cambio de contraseña).
- **Panel de administración (`/admin.html`):** dashboard (ventas, ticket promedio, gráfico de 14 días, pedidos por estado, top productos, stock bajo), gestión de pedidos (confirmar pago, enviar, entregar, cancelar, eliminar, verificar en Mercado Pago, exportar CSV), productos (crear, editar, ocultar, eliminar) y clientes (historial, bloquear/activar, cambiar rol).

## API
| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| GET | `/api/health` | Público | Estado del servicio y de la base de datos |
| GET | `/api/productos` | Público | Catálogo |
| GET | `/api/config/pagos` | Público | Métodos de pago disponibles |
| POST | `/api/auth/registro` · `/api/auth/login` | Público | Crear cuenta / iniciar sesión |
| GET | `/api/auth/yo` | Usuario | Datos de la sesión |
| POST | `/api/pedidos` | Cliente | Crear pedido (y cobro en Mercado Pago si aplica) |
| GET | `/api/cuenta/pedidos` | Cliente | Mis pedidos |
| POST | `/api/cuenta/pedidos/:id/{cancelar,pagar,verificar-pago,comprobante}` | Cliente | Acciones sobre mi pedido |
| PATCH / POST | `/api/cuenta/perfil` · `/api/cuenta/password` | Cliente | Mis datos / contraseña |
| POST | `/api/pagos/webhook/mercadopago` | Mercado Pago | Aviso de pago (se verifica en la API) |
| GET | `/api/pedidos` · `/api/admin/pedidos` | Admin | Todos los pedidos (`?estado=&q=&usuario_id=`) |
| GET | `/api/admin/resumen` | Admin | Dashboard |
| PATCH / DELETE / POST | `/api/admin/pedidos/:id` · `/verificar-pago` | Admin | Gestionar pedidos |
| GET / POST / PATCH / DELETE | `/api/admin/productos[/:id]` | Admin | Gestionar productos |
| GET / PATCH | `/api/admin/usuarios[/:id]` | Admin | Gestionar clientes y roles |

## Ejecutar en local
```powershell
Copy-Item .env.example .env   # y cambia la clave
docker compose up --build
# abrir http://localhost:8080
```

## Desplegar en Azure
```powershell
cd terraform
terraform init
terraform apply      # ver docs para el paso a paso
```
