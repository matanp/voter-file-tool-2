# The Ubuntu report server, in its own directory and state so that no plan or apply here can touch the older server in
# the repo root's main.tf. Create and switch to it with infrastructure/UBUNTU_RUNBOOK.md.

terraform {
  required_version = ">= 1.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.12"
    }
  }
}

# Same region as the production database.
provider "aws" {
  region = "us-east-2"
}

variable "ssh_public_key" {
  type        = string
  description = "Public half of the SSH key for the server, as one line."

  validation {
    condition     = startswith(var.ssh_public_key, "ssh-rsa ")
    error_message = "Lightsail documents only ssh-rsa public keys for import."
  }
}

# Lightsail refuses a name that any other resource in the region has, so the key pair, server and static IP each need
# their own.
resource "aws_lightsail_key_pair" "report_server" {
  name       = "report-server-ubuntu-key"
  public_key = var.ssh_public_key
}

resource "aws_lightsail_instance" "report_server" {
  name              = "report-server-ubuntu"
  availability_zone = "us-east-2a"
  blueprint_id      = "ubuntu_24_04"
  bundle_id         = "micro_3_0" # 1 GB RAM
  key_pair_name     = aws_lightsail_key_pair.report_server.name

  # Readable in the AWS console and stored in state, so it carries no secrets.
  user_data = file("${path.module}/user-data.sh")

  lifecycle {
    # user_data runs only at first boot, yet AWS replaces the whole server when it changes.
    ignore_changes = [user_data]
  }
}

# AWS closes every port that isn't listed. 8080 stays out, so the app is reached only through nginx.
resource "aws_lightsail_instance_public_ports" "report_server" {
  instance_name = aws_lightsail_instance.report_server.name

  port_info {
    protocol  = "tcp"
    from_port = 22
    to_port   = 22
  }

  port_info {
    protocol  = "tcp"
    from_port = 80
    to_port   = 80
  }

  port_info {
    protocol  = "tcp"
    from_port = 443
    to_port   = 443
  }

  lifecycle {
    replace_triggered_by = [aws_lightsail_instance.report_server.id]
  }
}

# DNS points here, so the address has to outlive any one server.
resource "aws_lightsail_static_ip" "report_server" {
  name = "report-server-ubuntu-ip"

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_lightsail_static_ip_attachment" "report_server" {
  static_ip_name = aws_lightsail_static_ip.report_server.name
  instance_name  = aws_lightsail_instance.report_server.name

  lifecycle {
    replace_triggered_by = [aws_lightsail_instance.report_server.id]
  }
}

output "static_ip_address" {
  value       = aws_lightsail_static_ip.report_server.ip_address
  description = "Point the report server's DNS record here to switch to this server."
}
