# 0.3.0-beta.97

- Compose host: when a published service declares `https` on 443, the stack issues its own DNS-validated certificate for the published hostnames and fronts the host with a load balancer. A certificate ARN, if given, is still used instead.

