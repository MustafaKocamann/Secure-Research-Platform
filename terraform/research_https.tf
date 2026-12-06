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

resource "aws_cloudfront_distribution" "research" {
  enabled = true
  comment = "${var.project} research HTTPS"

  origin {
    domain_name = aws_lb.research_origin.dns_name
    origin_id   = "research-private-alb"
    vpc_origin_config {
      vpc_origin_id       = aws_cloudfront_vpc_origin.research.id
      origin_read_timeout = 60
    }
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "research-private-alb"
    viewer_protocol_policy = "https-only"
    min_ttl                = 0
    default_ttl            = 0
    max_ttl                = 0
    forwarded_values {
      query_string = true
      headers      = ["X-API-Key"]
      cookies {
        forward = "none"
      }
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

output "research_https_url" {
  value = "https://${aws_cloudfront_distribution.research.domain_name}"
}
