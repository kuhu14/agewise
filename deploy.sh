#!/usr/bin/env bash
# Deploys the petticoat dashboard to AWS (ap-south-1) and loads the first month of data.
# Run from Git Bash in this folder:  ./deploy.sh
set -euo pipefail
cd "$(dirname "$0")"
STACK=petticoat-dashboard
REGION=ap-south-1

aws cloudformation deploy --region "$REGION" --stack-name "$STACK" \
  --template-file infra/template.yaml --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset

out() { aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
BUCKET=$(out BucketName); DIST=$(out DistributionId); FN=$(out RefreshFunctionName); URL=$(out SiteUrl)

# Upload the page and the assumption files (the population file is written by the Lambda).
aws s3 cp site/index.html "s3://$BUCKET/index.html" --region "$REGION" --content-type "text/html; charset=utf-8" --cache-control "max-age=300"
aws s3 cp site/data/age_likelihood.json "s3://$BUCKET/data/age_likelihood.json" --region "$REGION" --content-type application/json --cache-control "max-age=3600"
aws s3 cp site/data/country_factors.json "s3://$BUCKET/data/country_factors.json" --region "$REGION" --content-type application/json --cache-control "max-age=3600"

# First data load now, rather than waiting for the 1st of next month.
aws lambda invoke --region "$REGION" --function-name "$FN" --cli-read-timeout 310 /dev/stdout
echo
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/*" >/dev/null
echo "Dashboard: $URL"
