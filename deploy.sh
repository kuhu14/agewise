#!/usr/bin/env bash
# Deploys the Agewise dashboard and its AI chat to AWS (ap-south-1), loads the
# first month of data, and prints the public addresses.
# Run from Git Bash in this folder:  ./deploy.sh
# The chat uses Google Gemini; store its API key first (see README, "Deploying to AWS").
set -euo pipefail
# Git Bash would otherwise rewrite arguments such as /agewise/... and "/*" into Windows paths.
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")"
STACK=agewise
REGION=ap-south-1
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
ARTIFACTS="agewise-artifacts-$ACCOUNT"
KEY_PARAM=/agewise/gemini-api-key
# Main Gemini model; override with GEMINI_MODEL=gemini-flash-latest ./deploy.sh

echo "Checking the Gemini API key is stored..."
aws ssm get-parameter --region "$REGION" --name "$KEY_PARAM" --query Parameter.Name --output text >/dev/null \
  || { echo "Store the key first: aws ssm put-parameter --region $REGION --name $KEY_PARAM --type SecureString --value <key>"; exit 1; }

echo "1/5 Building the chat function..."
(cd worker && npm ci --no-audit --no-fund >/dev/null && npm test >/dev/null && npm run build:aws >/dev/null)

echo "2/5 Uploading the function code..."
if ! aws s3api head-bucket --bucket "$ARTIFACTS" 2>/dev/null; then
  aws s3api create-bucket --bucket "$ARTIFACTS" --region "$REGION" \
    --create-bucket-configuration LocationConstraint="$REGION" >/dev/null
  aws s3api put-public-access-block --bucket "$ARTIFACTS" --public-access-block-configuration \
    BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
fi
aws cloudformation package --region "$REGION" --template-file infra/template.yaml \
  --s3-bucket "$ARTIFACTS" --s3-prefix chat --output-template-file infra/packaged.yaml >/dev/null

echo "3/5 Creating or updating the AWS resources (the first run takes 5-15 minutes)..."
aws cloudformation deploy --region "$REGION" --stack-name "$STACK" \
  --template-file infra/packaged.yaml --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset \
  --parameter-overrides "GeminiModel=${GEMINI_MODEL:-gemini-flash-lite-latest}"

out() { aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
BUCKET=$(out BucketName); DIST=$(out DistributionId); FN=$(out RefreshFunctionName); URL=$(out SiteUrl); CHAT=$(out ChatApiUrl)

echo "4/5 Uploading the dashboard..."
# The uploaded page points its chat at this stack's chat address.
sed "s#const CHAT_API_URL='[^']*';#const CHAT_API_URL='$CHAT';#" site/index.html > infra/index.deploy.html
aws s3 cp infra/index.deploy.html "s3://$BUCKET/index.html" --region "$REGION" --content-type "text/html; charset=utf-8" --cache-control "max-age=300"
aws s3 cp site/favicon.svg "s3://$BUCKET/favicon.svg" --region "$REGION" --content-type image/svg+xml --cache-control "max-age=86400"
rm -f infra/index.deploy.html
aws s3 cp site/data/age_likelihood.json "s3://$BUCKET/data/age_likelihood.json" --region "$REGION" --content-type application/json --cache-control "max-age=3600"
aws s3 cp site/data/country_factors.json "s3://$BUCKET/data/country_factors.json" --region "$REGION" --content-type application/json --cache-control "max-age=3600"
aws s3 cp site/data/product.json "s3://$BUCKET/data/product.json" --region "$REGION" --content-type application/json --cache-control "max-age=3600"
aws s3 cp site/data/buyer_filters.json "s3://$BUCKET/data/buyer_filters.json" --region "$REGION" --content-type application/json --cache-control "max-age=3600"
aws s3 cp site/data/india_states.json "s3://$BUCKET/data/india_states.json" --region "$REGION" --content-type application/json --cache-control "max-age=3600"

echo "5/5 Loading the population data..."
# Start from the repo's copy if the bucket has none yet, so the site works even when
# the World Bank API is down. The refresh then replaces it with fresh figures.
if ! aws s3api head-object --bucket "$BUCKET" --key data/women_by_age.json --region "$REGION" >/dev/null 2>&1; then
  aws s3 cp site/data/women_by_age.json "s3://$BUCKET/data/women_by_age.json" --region "$REGION" --content-type application/json --cache-control "max-age=3600"
fi
aws lambda invoke --region "$REGION" --function-name "$FN" --cli-read-timeout 310 infra/refresh-result.json >/dev/null
if grep -q errorMessage infra/refresh-result.json; then
  echo "The World Bank refresh failed this time; the site keeps its current data and the monthly refresh will try again."
fi
cat infra/refresh-result.json; echo; rm -f infra/refresh-result.json
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/*" >/dev/null

echo
echo "Dashboard: $URL"
echo "Chat API:  $CHAT"
echo "To use the AWS chat on the GitHub Pages copy too, set CHAT_API_URL in site/index.html to the Chat API address and push."
