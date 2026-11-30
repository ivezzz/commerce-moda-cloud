# terraform/network.tf - Red privada (VNet), subredes y reglas de firewall (NSG)

resource "azurerm_virtual_network" "principal" {
  name                = "vnet-${var.proyecto}"
  location            = azurerm_resource_group.principal.location
  resource_group_name = azurerm_resource_group.principal.name
  address_space       = ["10.0.0.0/16"]
  tags                = local.etiquetas
}

# Subred de los contenedores (Container Apps, repartidos en zonas de disponibilidad)
resource "azurerm_subnet" "apps" {
  name                 = "snet-apps"
  resource_group_name  = azurerm_resource_group.principal.name
  virtual_network_name = azurerm_virtual_network.principal.name
  address_prefixes     = ["10.0.0.0/23"]

  delegation {
    name = "container-apps"
    service_delegation {
      name    = "Microsoft.App/environments"
      actions = ["Microsoft.Network/virtualNetworks/subnets/join/action"]
    }
  }
}

# Subred PRIVADA de la base de datos (sin acceso desde internet)
resource "azurerm_subnet" "db" {
  name                 = "snet-db"
  resource_group_name  = azurerm_resource_group.principal.name
  virtual_network_name = azurerm_virtual_network.principal.name
  address_prefixes     = ["10.0.2.0/24"]
  service_endpoints    = ["Microsoft.Storage"]

  delegation {
    name = "postgres"
    service_delegation {
      name    = "Microsoft.DBforPostgreSQL/flexibleServers"
      actions = ["Microsoft.Network/virtualNetworks/subnets/join/action"]
    }
  }
}

# Firewall de la subred de BD: solo PostgreSQL (5432) desde la subred de las apps
resource "azurerm_network_security_group" "db" {
  name                = "nsg-${var.proyecto}-db"
  location            = azurerm_resource_group.principal.location
  resource_group_name = azurerm_resource_group.principal.name
  tags                = local.etiquetas

  security_rule {
    name                       = "permitir-postgres-desde-apps"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_address_prefix      = "10.0.0.0/23"
    source_port_range          = "*"
    destination_address_prefix = "*"
    destination_port_range     = "5432"
  }

  security_rule {
    name                       = "denegar-todo-lo-demas"
    priority                   = 4000
    direction                  = "Inbound"
    access                     = "Deny"
    protocol                   = "*"
    source_address_prefix      = "*"
    source_port_range          = "*"
    destination_address_prefix = "*"
    destination_port_range     = "*"
  }
}

resource "azurerm_subnet_network_security_group_association" "db" {
  subnet_id                 = azurerm_subnet.db.id
  network_security_group_id = azurerm_network_security_group.db.id
}

# DNS privado para que las apps encuentren la BD por nombre dentro de la VNet
resource "azurerm_private_dns_zone" "postgres" {
  name                = "${var.proyecto}.private.postgres.database.azure.com"
  resource_group_name = azurerm_resource_group.principal.name
  tags                = local.etiquetas
}

resource "azurerm_private_dns_zone_virtual_network_link" "postgres" {
  name                  = "enlace-vnet"
  resource_group_name   = azurerm_resource_group.principal.name
  private_dns_zone_name = azurerm_private_dns_zone.postgres.name
  virtual_network_id    = azurerm_virtual_network.principal.id
}
