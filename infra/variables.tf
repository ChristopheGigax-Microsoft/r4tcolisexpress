variable "subscription_id" {
  description = "The Azure subscription ID to deploy to"
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", var.subscription_id))
    error_message = "The subscription_id must be a valid Azure subscription UUID."
  }
}

variable "domain" {
  description = "Azure deployment domain"
  type        = string
  default     = "r4t"
}

variable "workload" {
  description = "Azure deployment workload"
  type        = string
  default     = "clxp"
}

variable "environment" {
  description = "The environment deployed"
  type        = string
  default     = "dev"

  validation {
    condition     = contains(["dev", "stg", "pro"], var.environment)
    error_message = "The environment must be exactly dev, stg or pro."
  }
}

variable "location" {
  description = "Azure deployment location"
  type        = string
  default     = "swedencentral"
}

variable "region" {
  description = "Azure deployment region abbreviation used in resource names"
  type        = string
  default     = "swc"
}

variable "tags" {
  description = "The custom tags for all resources"
  type        = map(string)
  default     = {}
}

variable "resource_group_name" {
  description = "An existing resource group to reuse; leave empty to create a new group"
  type        = string
  default     = ""
}
