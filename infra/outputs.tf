output "resource_group_id" {
  description = "The ID of the created or reused resource group"
  value       = local.resource_group_id
}

output "resource_group_name" {
  description = "The name of the created or reused resource group"
  value       = local.resource_group_name
}

output "resource_group_location" {
  description = "The location of the created or reused resource group"
  value       = local.resource_group_location
}

output "fabric_workspace_id" {
  description = "The ID of the R4TColisExpress Fabric workspace"
  value       = fabric_workspace.this.id
}

output "fabric_sql_database_id" {
  description = "The ID of the R4TColisExpress Fabric SQL database"
  value       = fabric_sql_database.this.id
}

output "fabric_sql_database_name" {
  description = "The database name to use when connecting to Fabric SQL"
  value       = fabric_sql_database.this.properties.database_name
}

output "fabric_sql_server_fqdn" {
  description = "The Fabric SQL server fully qualified domain name"
  value       = fabric_sql_database.this.properties.server_fqdn
}
