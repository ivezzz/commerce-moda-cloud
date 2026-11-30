# terraform/providers.tf - Versiones y proveedor de Azure
terraform {
  required_version = ">= 1.6"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
    time = {
      source  = "hashicorp/time"
      version = "~> 0.12"
    }
  }
  # Estado local (terraform.tfstate) -> NO se sube a GitHub (.gitignore).
}

provider "azurerm" {
  subscription_id                 = var.subscription_id
  resource_provider_registrations = "none" # los registramos a mano con "az provider register"

  features {
    key_vault {
      purge_soft_delete_on_destroy    = true # "terraform destroy" borra el Key Vault por completo
      recover_soft_deleted_key_vaults = true
    }
    resource_group {
      prevent_deletion_if_contains_resources = false
    }
  }
}
