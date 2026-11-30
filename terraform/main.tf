# terraform/main.tf - Grupo de recursos, nombres únicos y monitoreo

data "azurerm_client_config" "actual" {} # tu usuario (el que ejecuta Terraform)

# Sufijo aleatorio: algunos nombres de Azure deben ser únicos en el mundo
resource "random_string" "sufijo" {
  length  = 5
  upper   = false
  special = false
}

locals {
  sufijo        = random_string.sufijo.result
  nombre_simple = replace(var.proyecto, "-", "") # para recursos que no aceptan guiones
  etiquetas = {
    proyecto      = var.proyecto
    entorno       = "academico"
    "gestionado-por" = "terraform"
  }
}

resource "azurerm_resource_group" "principal" {
  name     = "rg-${var.proyecto}-${var.ubicacion}"
  location = var.ubicacion
  tags     = local.etiquetas
}

# Logs de los contenedores (equivalente a CloudWatch)
resource "azurerm_log_analytics_workspace" "logs" {
  name                = "log-${var.proyecto}"
  location            = azurerm_resource_group.principal.location
  resource_group_name = azurerm_resource_group.principal.name
  sku                 = "PerGB2018"
  retention_in_days   = 30
  tags                = local.etiquetas
}
