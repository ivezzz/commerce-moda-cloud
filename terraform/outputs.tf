# terraform/outputs.tf - Datos que muestra Terraform al terminar

output "url_tienda" {
  description = "LINK PÚBLICO de la tienda (entregable)"
  value       = try("https://${azurerm_container_app.frontend[0].ingress[0].fqdn}", "Aun no desplegada (desplegar_apps = false)")
}

output "grupo_recursos" {
  value = azurerm_resource_group.principal.name
}

output "acr_servidor" {
  description = "Servidor del registro de imágenes"
  value       = azurerm_container_registry.acr.login_server
}

output "acr_nombre" {
  value = azurerm_container_registry.acr.name
}

output "app_frontend" {
  value = "ca-${var.proyecto}-frontend"
}

output "app_backend" {
  value = "ca-${var.proyecto}-backend"
}

output "postgres_servidor" {
  description = "Dirección privada de la BD (solo accesible dentro de la VNet)"
  value       = azurerm_postgresql_flexible_server.db.fqdn
}

output "url_admin" {
  description = "Panel de administración"
  value       = try("https://${azurerm_container_app.frontend[0].ingress[0].fqdn}/admin.html", "Aun no desplegada")
}

output "admin_email" {
  description = "Correo de la cuenta de administrador"
  value       = var.admin_email
}

output "admin_password" {
  description = "Contraseña del panel admin. Verla con: terraform output -raw admin_password"
  value       = random_password.admin.result
  sensitive   = true
}

output "key_vault" {
  value = azurerm_key_vault.kv.name
}

# ---------- Valores para los "secrets" de GitHub Actions (Día 5; no son contraseñas) ----------
output "github_AZURE_CLIENT_ID" {
  value = azurerm_user_assigned_identity.github.client_id
}

output "github_AZURE_TENANT_ID" {
  value = data.azurerm_client_config.actual.tenant_id
}

output "github_AZURE_SUBSCRIPTION_ID" {
  value = var.subscription_id
}
