# terraform/apps.tf - Azure Container Apps: entorno con zonas + apps frontend y backend
#
#   Internet --HTTPS--> frontend (Nginx, ingreso público) --HTTP interno--> backend (Node.js) --> PostgreSQL

# Entorno en la VNet, repartido en zonas de disponibilidad (alta disponibilidad)
resource "azurerm_container_app_environment" "env" {
  name                       = "cae-${var.proyecto}"
  location                   = azurerm_resource_group.principal.location
  resource_group_name        = azurerm_resource_group.principal.name
  log_analytics_workspace_id = azurerm_log_analytics_workspace.logs.id
  infrastructure_subnet_id   = azurerm_subnet.apps.id
  zone_redundancy_enabled    = true
  tags                       = local.etiquetas

  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption" # pagas solo lo que usas
  }

  lifecycle {
    ignore_changes = [infrastructure_resource_group_name]
  }
}

locals {
  # Solo se revela SI hay token configurado (no su valor): Terraform no permite usar datos sensibles en "count"
  mp_activo = nonsensitive(var.mp_access_token != "")
  env_pagos = {
    TIENDA_YAPE_NUMERO     = var.tienda_yape_numero
    TIENDA_YAPE_TITULAR    = var.tienda_yape_titular
    TIENDA_CUENTA_BANCARIA = var.tienda_cuenta_bancaria
  }
  imagen_backend  = "${azurerm_container_registry.acr.login_server}/backend:${var.image_tag}"
  imagen_frontend = "${azurerm_container_registry.acr.login_server}/frontend:${var.image_tag}"
}

# ---------- BACKEND (solo accesible dentro del entorno) ----------
resource "azurerm_container_app" "backend" {
  count                        = var.desplegar_apps ? 1 : 0
  name                         = "ca-${var.proyecto}-backend"
  container_app_environment_id = azurerm_container_app_environment.env.id
  resource_group_name          = azurerm_resource_group.principal.name
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"
  tags                         = local.etiquetas

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }

  registry {
    server   = azurerm_container_registry.acr.login_server
    identity = azurerm_user_assigned_identity.apps.id
  }

  # La clave se lee desde Key Vault (no está en el código ni en variables visibles)
  secret {
    name                = "db-password"
    key_vault_secret_id = azurerm_key_vault_secret.db_password.versionless_id
    identity            = azurerm_user_assigned_identity.apps.id
  }
  secret {
    name                = "admin-password"
    key_vault_secret_id = azurerm_key_vault_secret.admin_password.versionless_id
    identity            = azurerm_user_assigned_identity.apps.id
  }
  secret {
    name                = "session-secret"
    key_vault_secret_id = azurerm_key_vault_secret.session_secret.versionless_id
    identity            = azurerm_user_assigned_identity.apps.id
  }
  dynamic "secret" {
    for_each = local.mp_activo ? [1] : []
    content {
      name                = "mp-access-token"
      key_vault_secret_id = azurerm_key_vault_secret.mp_access_token[0].versionless_id
      identity            = azurerm_user_assigned_identity.apps.id
    }
  }

  ingress {
    external_enabled           = false # NO expuesto a internet
    target_port                = 3000
    transport                  = "http"
    allow_insecure_connections = true # tráfico interno dentro de la VNet
    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = var.replicas_minimas
    max_replicas = var.replicas_maximas

    container {
      name   = "backend"
      image  = local.imagen_backend
      cpu    = 0.25
      memory = "0.5Gi"

      env {
        name  = "PORT"
        value = "3000"
      }
      env {
        name  = "DB_HOST"
        value = azurerm_postgresql_flexible_server.db.fqdn
      }
      env {
        name  = "DB_PORT"
        value = "5432"
      }
      env {
        name  = "DB_NAME"
        value = var.db_nombre
      }
      env {
        name  = "DB_USER"
        value = var.db_usuario
      }
      env {
        name  = "DB_SSL"
        value = "true" # conexión cifrada (TLS) a PostgreSQL
      }
      env {
        name  = "ZONA"
        value = "${var.ubicacion} (zone-redundant)"
      }
      env {
        name        = "DB_PASSWORD"
        secret_name = "db-password"
      }
      env {
        name        = "ADMIN_PASSWORD"
        secret_name = "admin-password"
      }
      env {
        name        = "SESSION_SECRET"
        secret_name = "session-secret"
      }
      env {
        name  = "ADMIN_EMAIL"
        value = var.admin_email
      }
      env {
        name  = "MP_MODO"
        value = var.mp_modo
      }
      # Datos de Yape / transferencia: solo se envían si se configuraron
      dynamic "env" {
        for_each = { for nombre, valor in local.env_pagos : nombre => valor if valor != "" }
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = local.mp_activo ? [1] : []
        content {
          name        = "MP_ACCESS_TOKEN"
          secret_name = "mp-access-token"
        }
      }

      # Health checks: si falla, Azure reinicia o saca la réplica del balanceo
      liveness_probe {
        transport               = "HTTP"
        port                    = 3000
        path                    = "/health"
        initial_delay           = 15
        interval_seconds        = 15
        failure_count_threshold = 3
      }
      readiness_probe {
        transport               = "HTTP"
        port                    = 3000
        path                    = "/health"
        interval_seconds        = 10
        failure_count_threshold = 3
      }
    }

    # Autoscaling: agrega réplicas si hay muchas solicitudes simultáneas
    http_scale_rule {
      name                = "concurrencia-http"
      concurrent_requests = tostring(var.solicitudes_por_replica)
    }
  }

  lifecycle {
    ignore_changes = [template[0].container[0].image] # la imagen la actualiza GitHub Actions
  }

  depends_on = [time_sleep.esperar_permisos, azurerm_postgresql_flexible_server_database.tienda]
}

# ---------- FRONTEND (público, con HTTPS automático) ----------
resource "azurerm_container_app" "frontend" {
  count                        = var.desplegar_apps ? 1 : 0
  name                         = "ca-${var.proyecto}-frontend"
  container_app_environment_id = azurerm_container_app_environment.env.id
  resource_group_name          = azurerm_resource_group.principal.name
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"
  tags                         = local.etiquetas

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }

  registry {
    server   = azurerm_container_registry.acr.login_server
    identity = azurerm_user_assigned_identity.apps.id
  }

  ingress {
    external_enabled           = true  # público en internet
    target_port                = 8080
    transport                  = "auto"
    allow_insecure_connections = false # HTTP se redirige a HTTPS
    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = var.replicas_minimas
    max_replicas = var.replicas_maximas

    container {
      name   = "frontend"
      image  = local.imagen_frontend
      cpu    = 0.25
      memory = "0.5Gi"

      # Nginx reenvía /api/* al backend interno
      env {
        name  = "BACKEND_URL"
        value = "http://${azurerm_container_app.backend[0].ingress[0].fqdn}"
      }

      liveness_probe {
        transport               = "HTTP"
        port                    = 8080
        path                    = "/health"
        initial_delay           = 5
        interval_seconds        = 15
        failure_count_threshold = 3
      }
      readiness_probe {
        transport               = "HTTP"
        port                    = 8080
        path                    = "/health"
        interval_seconds        = 10
        failure_count_threshold = 3
      }
    }

    http_scale_rule {
      name                = "concurrencia-http"
      concurrent_requests = tostring(var.solicitudes_por_replica)
    }
  }

  lifecycle {
    ignore_changes = [template[0].container[0].image]
  }

  depends_on = [time_sleep.esperar_permisos]
}
