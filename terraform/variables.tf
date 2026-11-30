# terraform/variables.tf - Parámetros del proyecto (se cambian en terraform.tfvars)

variable "subscription_id" {
  description = "ID de tu suscripción Azure for Students (az account show --query id -o tsv)"
  type        = string
}

variable "ubicacion" {
  description = "Región de Azure (Azure for Students solo permite algunas)"
  type        = string
  default     = "canadacentral"
}

variable "proyecto" {
  description = "Nombre corto del proyecto (minúsculas y guiones)"
  type        = string
  default     = "killa-moda"
}

variable "github_repo" {
  description = "Repositorio de GitHub (usuario/repositorio) autorizado para desplegar"
  type        = string
  default     = "ivezzz/commerce-moda-cloud"
}

# ---------- Contenedores (Azure Container Apps) ----------
variable "desplegar_apps" {
  description = "false = solo infraestructura base (Día 3). true = también las apps (Día 4, ya con imágenes en ACR)"
  type        = bool
  default     = false
}

variable "image_tag" {
  description = "Etiqueta inicial de las imágenes Docker"
  type        = string
  default     = "latest"
}

variable "replicas_minimas" {
  description = "Réplicas mínimas por app (2 = alta disponibilidad entre zonas)"
  type        = number
  default     = 2
}

variable "replicas_maximas" {
  description = "Réplicas máximas por app (autoscaling)"
  type        = number
  default     = 4
}

variable "solicitudes_por_replica" {
  description = "Solicitudes simultáneas por réplica que disparan el autoscaling"
  type        = number
  default     = 50
}

# ---------- Base de datos ----------
variable "db_nombre" {
  type    = string
  default = "tienda"
}

variable "db_usuario" {
  type    = string
  default = "tienda"
}

variable "db_sku" {
  description = "Tamaño del servidor PostgreSQL (B_Standard_B1ms = el más barato)"
  type        = string
  default     = "B_Standard_B1ms"
}

# ---------- Cuentas y pagos (v4) ----------
variable "admin_email" {
  description = "Correo de la cuenta de administrador (la contraseña la genera Terraform y va a Key Vault)"
  type        = string
  default     = "admin@killamoda.pe"
}

variable "mp_access_token" {
  description = "Access Token de Mercado Pago (de prueba o producción). Vacío = pago con tarjeta desactivado"
  type        = string
  default     = ""
  sensitive   = true
}

variable "mp_modo" {
  description = "prueba o produccion"
  type        = string
  default     = "prueba"
}

variable "tienda_yape_numero" {
  description = "Número de Yape/Plin de la tienda (vacío = método oculto)"
  type        = string
  default     = ""
}

variable "tienda_yape_titular" {
  description = "Titular del Yape/Plin"
  type        = string
  default     = ""
}

variable "tienda_cuenta_bancaria" {
  description = "Texto con banco y número de cuenta para transferencias (vacío = método oculto)"
  type        = string
  default     = ""
}
