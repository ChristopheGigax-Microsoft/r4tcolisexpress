resource "azurerm_fabric_capacity" "this" {
  name                = format("fc%s", local.resource_suffix_lowercase)
  resource_group_name = local.resource_group_name
  location            = local.resource_group_location

  administration_members = [data.azuread_user.current.user_principal_name]

  sku {
    name = "F4"
    tier = "Fabric"
  }

  tags = local.tags
}

data "fabric_capacity" "this" {
  display_name = azurerm_fabric_capacity.this.name

  depends_on = [azurerm_fabric_capacity.this]
}

resource "fabric_workspace" "this" {
  display_name = "R4TColisExpress"
  capacity_id  = data.fabric_capacity.this.id
}

resource "fabric_sql_database" "this" {
  display_name = "R4TColisExpress"
  workspace_id = fabric_workspace.this.id
}