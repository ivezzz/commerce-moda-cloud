# terraform/github.tf - Permite que GitHub Actions despliegue SIN guardar contraseñas (OIDC)

resource "azurerm_user_assigned_identity" "github" {
  name                = "id-${var.proyecto}-github"
  location            = azurerm_resource_group.principal.location
  resource_group_name = azurerm_resource_group.principal.name
  tags                = local.etiquetas
}

# Solo la rama "main" de TU repositorio puede usar esta identidad
resource "azurerm_federated_identity_credential" "github_main" {
  name                = "github-main"
  resource_group_name = azurerm_resource_group.principal.name
  parent_id           = azurerm_user_assigned_identity.github.id
  audience            = ["api://AzureADTokenExchange"]
  issuer              = "https://token.actions.githubusercontent.com"
  subject             = "repo:ivezzz@283814057/commerce-moda-cloud@1477299757:ref:refs/heads/main" # formato nuevo de GitHub (incluye IDs)
}

# Mínimo privilegio: subir imágenes al ACR...
resource "azurerm_role_assignment" "github_acr_push" {
  scope                = azurerm_container_registry.acr.id
  role_definition_name = "AcrPush"
  principal_id         = azurerm_user_assigned_identity.github.principal_id
}

# ...y actualizar recursos SOLO dentro del grupo del proyecto
resource "azurerm_role_assignment" "github_rg" {
  scope                = azurerm_resource_group.principal.id
  role_definition_name = "Contributor"
  principal_id         = azurerm_user_assigned_identity.github.principal_id
}
