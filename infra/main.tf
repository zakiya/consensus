terraform {
  required_version = ">= 1.5.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

variable "region" {
  description = "AWS region for the DynamoDB tables."
  type        = string
  default     = "us-east-1"
}

variable "responses_table_name" {
  description = "Name of the table holding individual submissions."
  type        = string
  default     = "consensus-responses"
}

variable "counters_table_name" {
  description = "Name of the table holding aggregated counters."
  type        = string
  default     = "consensus-counters"
}

provider "aws" {
  region = var.region
}

resource "aws_dynamodb_table" "responses" {
  name         = var.responses_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "version"
  range_key    = "submissionId"

  attribute {
    name = "version"
    type = "S"
  }

  attribute {
    name = "submissionId"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "counters" {
  name         = var.counters_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "version"
  range_key    = "statementId"

  attribute {
    name = "version"
    type = "S"
  }

  attribute {
    name = "statementId"
    type = "N"
  }

  point_in_time_recovery {
    enabled = true
  }
}

data "aws_iam_policy_document" "app" {
  statement {
    effect = "Allow"
    actions = [
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "dynamodb:Query",
      "dynamodb:BatchGetItem",
    ]
    resources = [
      aws_dynamodb_table.responses.arn,
      aws_dynamodb_table.counters.arn,
    ]
  }

  # TransactWriteItems is authorized at the table level too, but it requires
  # action coverage on all underlying ops (Put/Update). Those are granted above.
}

resource "aws_iam_policy" "app" {
  name        = "consensus-app"
  description = "Read/write access for the Consensus app's DynamoDB tables."
  policy      = data.aws_iam_policy_document.app.json
}

output "responses_table_name" {
  value = aws_dynamodb_table.responses.name
}

output "counters_table_name" {
  value = aws_dynamodb_table.counters.name
}

output "app_policy_arn" {
  description = "Attach this to the IAM role used by your compute (EC2 instance role, ECS task role, Lambda execution role, etc.)."
  value       = aws_iam_policy.app.arn
}
