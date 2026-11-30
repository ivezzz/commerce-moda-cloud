# terraform/database.tf - PostgreSQL administrado, solo accesible dentro de la red privada

resource "azurerm_postgresql_flexible_server" "db" {
  name                          = "psql-${var.proyecto}-${local.sufijo}"
  location                      = azurerm_resource_group.principal.location
  resource_group_name           = azurerm_resource_group.principal.name
  version                       = "16"
  sku_name                      = var.db_sku
  storage_mb                    = 32768
  backup_retention_days         = 7
  administrator_login           = var.db_usuario
  administrator_password        = random_password.db.result
  delegated_subnet_id           = azurerm_subnet.db.id
  private_dns_zone_id           = azurerm_private_dns_zone.postgres.id
  public_network_access_enabled = false # NO accesible desde internet
  tags                          = local.etiquetas

  depends_on = [azurerm_private_dns_zone_virtual_network_link.postgres]

  lifecycle {
    ignore_changes = [zone] # Azure elige la zona; evitamos cambios innecesarios
  }
}

resource "azurerm_postgresql_flexible_server_database" "tienda" {
  name      = var.db_nombre
  server_id = azurerm_postgresql_flexible_server.db.id
  charset   = "UTF8"
  collation = "en_US.utf8"
}
