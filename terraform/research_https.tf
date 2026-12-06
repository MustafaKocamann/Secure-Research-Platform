data "aws_ec2_managed_prefix_list" "cloudfront_origin" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

resource "aws_security_group" "research_origin" {
  name   = "${var.project}-private-alb"
  vpc_id = aws_vpc.main.id

  ingress {
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    prefix_list_ids = [data.aws_ec2_managed_prefix_list.cloudfront_origin.id]
  }

  ingress {
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    security_groups = [aws_security_group.research_gateway.id]
  }

  egress {
    from_port   = 8000
    to_port     = 8000
    protocol    = "tcp"
    cidr_blocks = [aws_vpc.main.cidr_block]
  }
}

resource "aws_lb" "research_origin" {
  name               = "${var.project}-private-alb"
  internal           = true
  load_balancer_type = "application"
  security_groups    = [aws_security_group.research_origin.id]
  subnets            = aws_subnet.private[*].id
}

resource "aws_lb_target_group" "research_origin" {
  name        = "${var.project}-private-tg"
  port        = 8000
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id

  health_check {
    path              = "/health"
    healthy_threshold = 2
  }
}

resource "aws_lb_listener" "research_origin" {
  load_balancer_arn = aws_lb.research_origin.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.research_origin.arn
  }
}

resource "aws_cloudfront_vpc_origin" "research" {
  vpc_origin_endpoint_config {
    name                   = "${var.project}-private-origin"
    arn                    = aws_lb.research_origin.arn
    http_port              = 80
    https_port             = 443
    origin_protocol_policy = "http-only"

    origin_ssl_protocols {
      items    = ["TLSv1.2"]
      quantity = 1
    }
  }
  depends_on = [aws_lb_listener.research_origin]
}

resource "aws_security_group" "research_gateway" {
  name   = "${var.project}-api-gateway"
  vpc_id = aws_vpc.main.id

  egress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = [aws_vpc.main.cidr_block]
  }
}

resource "aws_apigatewayv2_vpc_link" "research" {
  name               = "${var.project}-api-gateway"
  security_group_ids = [aws_security_group.research_gateway.id]
  subnet_ids         = aws_subnet.private[*].id
}

resource "aws_apigatewayv2_api" "research" {
  name          = "${var.project}-https"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_integration" "research" {
  api_id                 = aws_apigatewayv2_api.research.id
  integration_type       = "HTTP_PROXY"
  integration_method     = "ANY"
  integration_uri        = aws_lb_listener.research_origin.arn
  connection_type        = "VPC_LINK"
  connection_id          = aws_apigatewayv2_vpc_link.research.id
  payload_format_version = "1.0"
  timeout_milliseconds   = 30000

  request_parameters = {
    "overwrite:path" = "$request.path"
  }
}

resource "aws_apigatewayv2_route" "research" {
  api_id    = aws_apigatewayv2_api.research.id
  route_key = "$default"
  target    = "integrations/${aws_apigatewayv2_integration.research.id}"
}

resource "aws_apigatewayv2_stage" "research" {
  api_id      = aws_apigatewayv2_api.research.id
  name        = "$default"
  auto_deploy = true
}

output "research_https_url" {
  value = aws_apigatewayv2_api.research.api_endpoint
}
