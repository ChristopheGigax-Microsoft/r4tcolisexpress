terraform {
  required_version = ">= 1.8.0, < 2.0.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "= 5.15.0"
    }

    random = {
      source  = "hashicorp/random"
      version = "= 3.9.1"
    }

    azapi = {
      source  = "Azure/azapi"
      version = "= 2.14.0"
    }

    fabric = {
      source  = "microsoft/fabric"
      version = "= 1.15.1"
    }
  }

  backend "local" {}
}

provider "azurerm" {
  resource_provider_registrations = "none"
  storage_use_azuread             = true

  features {}
}

provider "azapi" {
  subscription_id = var.subscription_id
}

provider "azuread" {}

provider "fabric" {
  tenant_id = data.azurerm_client_config.current.tenant_id
  use_cli   = true
}