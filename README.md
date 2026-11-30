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

## API
| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/health` | Estado del servicio y de la base de datos |
| GET | `/api/productos` | Catálogo (filtro opcional `?categoria=Polos`) |
| POST | `/api/pedidos` | Crea un pedido y descuenta stock |
| GET | `/api/pedidos` | Últimos 50 pedidos |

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
