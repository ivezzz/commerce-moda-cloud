# Diagramas – Killa Moda (e-commerce en Azure)

> GitHub dibuja estos diagramas automáticamente. Abre este archivo en GitHub y toma captura de cada uno.

## 1. Arquitectura en la nube

```mermaid
flowchart TB
    U["👤 Cliente / Admin<br/>(navegador)"] -->|"HTTPS 443"| ING

    subgraph AZ["☁️ Azure – canadacentral (Resource Group rg-killa-moda-canadacentral)"]
        subgraph VNET["VNet 10.0.0.0/16"]
            subgraph SNAPPS["Subred apps 10.0.0.0/23"]
                subgraph ENV["Container Apps Environment<br/>(redundante en zonas 1-2-3)"]
                    ING["⚖️ Ingress / Balanceador<br/>HTTPS administrado"]
                    subgraph FE["Frontend Nginx (2 a 4 réplicas)"]
                        F1["Réplica zona A"]
                        F2["Réplica zona B"]
                    end
                    subgraph BE["Backend Node.js API (2 a 4 réplicas)<br/>ingress interno"]
                        B1["Réplica zona A"]
                        B2["Réplica zona B"]
                    end
                end
            end
            subgraph SNDB["Subred BD 10.0.2.0/24 + NSG (solo 5432 desde apps)"]
                DB[("🐘 PostgreSQL 16<br/>Flexible Server<br/>(privado)")]
            end
        end
        KV["🔐 Key Vault<br/>db-password, admin-password,<br/>session-secret, mp-token"]
        ACR["📦 Azure Container Registry"]
        ID["🪪 Identidad administrada<br/>(AcrPull + KV Get)"]
        LOG["📊 Log Analytics<br/>logs y métricas"]
    end

    ING --> F1 & F2
    F1 & F2 -->|"/api/*"| B1 & B2
    B1 & B2 -->|"TLS 5432"| DB
    ID -.-> KV
    ID -.-> ACR
    ENV -.-> LOG
    B1 & B2 <-->|"crear preferencia /<br/>webhook de pago"| MP["💳 Mercado Pago"]

    subgraph GH["🐙 GitHub"]
        REPO["Repositorio<br/>código + Terraform"] --> GA["GitHub Actions<br/>CI/CD"]
    end
    GA -->|"OIDC (sin claves)"| ACR
    GA -->|"az containerapp update"| ENV
    TF["🏗️ Terraform (IaC)"] -->|"crea toda la infraestructura"| AZ
```

## 2. Flujo del programa (compra de un cliente)

```mermaid
flowchart TD
    A([Inicio: cliente abre la tienda]) --> B[Ver catálogo<br/>GET /api/productos]
    B --> C[Agregar productos al carrito]
    C --> D{¿Tiene sesión?}
    D -- No --> E[Registrarse o ingresar<br/>POST /api/auth/registro · login]
    E --> F
    D -- Sí --> F[Checkout: datos de envío<br/>y método de pago]
    F --> G[POST /api/pedidos]
    G --> H{¿Hay stock?<br/>transacción + bloqueo}
    H -- No --> I[Mostrar error de stock] --> C
    H -- Sí --> J[Crear pedido PENDIENTE<br/>y descontar stock]
    J --> K{Método de pago}
    K -- Mercado Pago --> L[Crear preferencia en MP<br/>y redirigir al pago]
    L --> M{Resultado del pago}
    M -- Aprobado --> N[Webhook / verificación<br/>valida el monto]
    N --> O[Pedido PAGADO]
    M -- Rechazado / pendiente --> P[Pedido sigue PENDIENTE<br/>puede reintentar 'Pagar ahora']
    P --> L
    K -- Yape/Plin o Transferencia --> Q[Cliente reporta N° de operación]
    Q --> R[Admin verifica y confirma] --> O
    K -- Contra entrega --> S[Pedido queda PENDIENTE]
    O --> T[Admin marca ENVIADO]
    S --> T
    T --> U[Admin marca ENTREGADO]
    U --> V([Fin: cliente ve el historial<br/>en Mi cuenta])
    J -. el cliente cancela .-> W[CANCELADO<br/>se devuelve el stock]
```

## 3. Flujo de CI/CD (GitHub Actions)

```mermaid
flowchart LR
    A[git push a main] --> B[Job 'pruebas'<br/>npm ci + node --check<br/>docker build]
    B -->|OK| C[Login a Azure con OIDC]
    B -->|Falla| X[❌ Se detiene<br/>no se despliega]
    C --> D[Build y push de imágenes<br/>al ACR con tag = SHA]
    D --> E[az containerapp update<br/>backend y frontend]
    E --> F[Nueva revisión<br/>sin cortar el servicio]
    F --> G[Smoke test<br/>curl /api/health]
    G -->|200| H[✅ Despliegue exitoso]
```

## 4. Alta disponibilidad y autoscaling

```mermaid
flowchart LR
    T[Tráfico normal] --> R2[2 réplicas mínimo<br/>en zonas distintas]
    R2 -->|más de 50 solicitudes<br/>simultáneas por réplica| R4[Escala hasta 4 réplicas]
    R4 -->|baja la carga<br/>~5 min| R2
    HC[Health checks<br/>liveness / readiness] -.->|réplica falla:<br/>se reinicia y sale del balanceo| R2
```
