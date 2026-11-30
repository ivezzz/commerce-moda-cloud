# terraform/security.tf - Identidades, permisos mínimos y Key Vault (secretos)

# Identidad administrada de las apps: sin contraseñas, Azure la gestiona
resource "azurerm_user_assigned_identity" "apps" {
  name                = "id-${var.proyecto}-apps"
  location            = azurerm_resource_group.principal.location
  resource_group_name = azurerm_resource_group.principal.name
  tags                = local.etiquetas
}

# ---------- Registro de imágenes (equivalente a ECR) ----------
resource "azurerm_container_registry" "acr" {
  name                = "acr${local.nombre_simple}${local.sufijo}"
  location            = azurerm_resource_group.principal.location
  resource_group_name = azurerm_resource_group.principal.name
  sku                 = "Basic"
  admin_enabled       = false # sin usuario/clave: se accede con identidades
  tags                = local.etiquetas
}

# Las apps SOLO pueden descargar imágenes (mínimo privilegio)
resource "azurerm_role_assignment" "apps_acr_pull" {
  scope                = azurerm_container_registry.acr.id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_user_assigned_identity.apps.principal_id
}

# ---------- Key Vault: guarda la clave de la base de datos ----------
resource "azurerm_key_vault" "kv" {
  name                       = "kv-${local.nombre_simple}-${local.sufijo}"
  location                   = azurerm_resource_group.principal.location
  resource_group_name        = azurerm_resource_group.principal.name
  tenant_id                  = data.azurerm_client_config.actual.tenant_id
  sku_name                   = "standard"
  soft_delete_retention_days = 7
  purge_protection_enabled   = false # proyecto académico: permite borrarlo
  tags                       = local.etiquetas
}

# Tu usuario puede administrar secretos (para que Terraform guarde la clave)
resource "azurerm_key_vault_access_policy" "terraform" {
  key_vault_id       = azurerm_key_vault.kv.id
  tenant_id          = data.azurerm_client_config.actual.tenant_id
  object_id          = data.azurerm_client_config.actual.object_id
  secret_permissions = ["Get", "List", "Set", "Delete", "Purge", "Recover"]
}

# Las apps SOLO pueden LEER secretos (mínimo privilegio)
resource "azurerm_key_vault_access_policy" "apps" {
  key_vault_id       = azurerm_key_vault.kv.id
  tenant_id          = data.azurerm_client_config.actual.tenant_id
  object_id          = azurerm_user_assigned_identity.apps.principal_id
  secret_permissions = ["Get"]
}

# Clave aleatoria de la BD: nadie la escribe ni aparece en el código
resource "random_password" "db" {
  length           = 24
  special          = true
  override_special = "!#%^*()-_=+[]{}:?"
}

resource "azurerm_key_vault_secret" "db_password" {
  name         = "db-password"
  value        = random_password.db.result
  key_vault_id = azurerm_key_vault.kv.id
  content_type = "password"
  depends_on   = [azurerm_key_vault_access_policy.terraform]
}

# Contraseña de la cuenta de administrador (la crea el backend al arrancar)
resource "random_password" "admin" {
  length  = 16
  special = false # fácil de escribir, pero larga y aleatoria
}

resource "random_password" "session" {
  length  = 64
  special = false
}

resource "azurerm_key_vault_secret" "admin_password" {
  name         = "admin-password"
  value        = random_password.admin.result
  key_vault_id = azurerm_key_vault.kv.id
  content_type = "password"
  depends_on   = [azurerm_key_vault_access_policy.terraform]
}

# Clave con la que el backend firma las sesiones de todos los usuarios
resource "azurerm_key_vault_secret" "session_secret" {
  name         = "session-secret"
  value        = random_password.session.result
  key_vault_id = azurerm_key_vault.kv.id
  content_type = "hmac-key"
  depends_on   = [azurerm_key_vault_access_policy.terraform]
}

# Token de Mercado Pago (solo si se configuró)
resource "azurerm_key_vault_secret" "mp_access_token" {
  count        = local.mp_activo ? 1 : 0
  name         = "mp-access-token"
  value        = var.mp_access_token
  key_vault_id = azurerm_key_vault.kv.id
  content_type = "api-token"
  depends_on   = [azurerm_key_vault_access_policy.terraform]
}

# Azure tarda en aplicar permisos nuevos; esperamos antes de crear las apps
resource "time_sleep" "esperar_permisos" {
  create_duration = "60s"
  depends_on = [
    azurerm_role_assignment.apps_acr_pull,
    azurerm_key_vault_access_policy.apps,
  ]
}
