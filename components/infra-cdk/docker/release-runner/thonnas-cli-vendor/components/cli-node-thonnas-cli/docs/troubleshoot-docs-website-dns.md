# Troubleshooting: beta.docs.thonnas-mvp.parfiamlabs.com Not Working

## Root cause (verified via AWS CLI)

**Missing Route53 DNS record.** The hostname `beta.docs.thonnas-mvp.parfiamlabs.com` has no A or CNAME record pointing to the CloudFront distribution. Only the ACM validation CNAME exists (`_80dbed...beta.docs.thonnas-mvp.parfiamlabs.com`).

## What exists

| Resource | Status |
|----------|--------|
| CloudFront distribution | OK — Id `E1KTC1R2UN098W`, domain `d1z5o03xt8h10l.cloudfront.net`, alias `beta.docs.thonnas-mvp.parfiamlabs.com` |
| S3 bucket | OK — `beta.docs.thonnas-mvp.parfiamlabs.com`, root `index.html` present, website config set |
| ACM certificate | OK — Used by CloudFront (us-east-1) |
| Route53 A/ALIAS for docs hostname | **Missing** |

## Fix: Add Route53 A (alias) record

Run the following (replace `HOSTED_ZONE_ID` with your zone ID; for `parfiamlabs.com` it is `Z0611024ZP56P4QJ72BN`):

```bash
# Create change batch file
cat > /tmp/docs-alias.json << 'EOF'
{
  "Changes": [
    {
      "Action": "UPSERT",
      "ResourceRecordSet": {
        "Name": "beta.docs.thonnas-mvp.parfiamlabs.com",
        "Type": "A",
        "AliasTarget": {
          "HostedZoneId": "Z2FDTNDATAQYW2",
          "DNSName": "d1z5o03xt8h10l.cloudfront.net",
          "EvaluateTargetHealth": false
        }
      }
    }
  ]
}
EOF

# Apply the change
aws route53 change-resource-record-sets \
  --hosted-zone-id Z0611024ZP56P4QJ72BN \
  --change-batch file:///tmp/docs-alias.json
```

After the change propagates (usually within a few minutes), https://beta.docs.thonnas-mvp.parfiamlabs.com/ should resolve and serve the site.

## Optional: Verify DNS

```bash
# Before fix: empty or wrong target
dig +short beta.docs.thonnas-mvp.parfiamlabs.com

# After fix: should resolve to CloudFront IPs
dig +short beta.docs.thonnas-mvp.parfiamlabs.com
```

## Infra follow-up

Ensure the CDK stack that creates the docs static site (CloudFront + S3) also creates this Route53 A record when a custom domain is configured, so future deploys do not depend on manual DNS.

