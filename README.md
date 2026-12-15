# Petticoat demand dashboard

A dashboard that estimates how many women are likely to buy or wear a petticoat (the underskirt worn with a saree), broken down by age group. It covers nine countries: India, the United States, the United Kingdom, the UAE, Canada, Singapore, Malaysia, New Zealand and Australia.

Population figures come from the World Bank and refresh automatically every month. The likelihood figures are estimates, and the dashboard shows every one of them in its Assumptions tables.

## What the dashboard shows

- Total likely buyers, in India and abroad
- Likely buyers outside India, ranked by country
- A breakdown by age group for the selected country
- How the number of women aged 30–64 has changed since 2000
- The assumptions behind every estimate

## How the estimate works

For each country and 5-year age group:

```
likely buyers = women in the target group × likelihood for that age group × wear factor
```

- **Women in the target group.** In India this is every woman in the age group. Elsewhere it is women of Indian origin, estimated from the size of the diaspora and its share of women.
- **Likelihood by age** ([site/data/age_likelihood.json](site/data/age_likelihood.json)) is the share of women in each age group who wear petticoats. It is 0% under 15, rises through the twenties, and peaks at 75% between 45 and 69.
- **Wear factor** ([site/data/country_factors.json](site/data/country_factors.json)) scales the likelihood down outside India, where sarees are worn less often. The same file also holds the diaspora sizes and a wedding score for each country.

The likelihood figures, wear factors and diaspora sizes are illustrative and should be checked before they are used for real decisions. You can tune them by editing the two JSON files.

## Data source

Female population by age group: [World Bank Open Data](https://data.worldbank.org/), indicators `SP.POP.<band>.FE`, based on UN World Population Prospects. Licensed CC BY 4.0.

## Project layout

```
site/
  index.html                 the dashboard (a single page, charts drawn with D3)
  data/age_likelihood.json   likelihood by age group
  data/country_factors.json  diaspora sizes, wedding scores and wear factors
infra/
  template.yaml              AWS setup (CloudFormation)
  deploy-policy.json         permissions the deploying AWS user needs
deploy.sh                    creates everything on AWS and publishes the site
```

The page also needs `site/data/women_by_age.json`, the population file. It is not in this repo: the monthly refresh writes it on AWS. Until it exists, the page cannot load its data.

## Hosting on AWS

[infra/template.yaml](infra/template.yaml) creates the following in `ap-south-1` (Mumbai):

- A private S3 bucket holding the site, served over HTTPS through CloudFront
- A Lambda function (Python 3.13) that fetches the World Bank data and writes `data/women_by_age.json`. If the data comes back incomplete, it keeps the previous file instead of overwriting it.
- An EventBridge schedule that runs the function at 09:00 Singapore time on the 1st of every month

At light traffic this should cost well under $1 a month.

### Deploying

1. The AWS user that runs the deploy needs the permissions in [infra/deploy-policy.json](infra/deploy-policy.json). Replace `YOUR_ACCOUNT_ID` with your 12-digit AWS account number. Then attach the file as an inline policy: IAM → Users → *your user* → Add permissions → Create inline policy → JSON.
2. With the AWS CLI configured, run this from Git Bash or another Bash shell:

   ```bash
   ./deploy.sh
   ```

   The script creates the AWS resources, uploads the page, loads the first month of data and prints the dashboard's public address.

## Status

The code is complete but has not been deployed yet, so there is no live site so far. The CloudFormation template has not been checked against AWS. It will be tested on its first deploy.
