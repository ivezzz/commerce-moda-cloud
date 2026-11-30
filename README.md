# Killa Moda – E-commerce de ropa en AWS

Proyecto Final del curso **Proyecto Servicios Cloud** (UTP).
Tienda online de moda (catálogo con talla, color, precio y stock + pedidos) desplegada en AWS con IaC, contenedores, CI/CD, seguridad y alta disponibilidad.

## Arquitectura
Usuario → HTTPS → Application Load Balancer (2 zonas) → ECS Fargate (frontend Nginx + backend Node.js) → RDS PostgreSQL (subred privada).
Servicios: VPC, ECR, Secrets Manager, CloudWatch, GitHub Actions, Terraform.

## Estructura
| Carpeta | Contenido |
|---|---|
| `frontend/` | Página web (HTML/CSS/JS) servida por Nginx |
| `backend/` | API REST Node.js/Express + `sql/init.sql` |
| `terraform/` | Infraestructura como código (AWS) |
| `.github/workflows/` | Pipeline CI/CD |
| `docs/` | Diagramas e informe |

## API
| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/health` | Estado del servicio y de la base de datos |
| GET | `/api/productos` | Catálogo (filtro opcional `?categoria=Polos`) |
| POST | `/api/pedidos` | Crea un pedido y descuenta stock |
| GET | `/api/pedidos` | Últimos 50 pedidos |

Ejemplo de pedido:
```json
{ "cliente_nombre": "Ana Pérez", "cliente_email": "ana@correo.com",
  "items": [ { "producto_id": 1, "cantidad": 2 } ] }
```

## Ejecutar en local
```powershell
Copy-Item .env.example .env   # y cambia la clave
docker compose up --build
# abrir http://localhost:8080
```
