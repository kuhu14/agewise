# Petticoat demand dashboard

A dashboard that estimates how many women are likely to buy or wear a petticoat (the underskirt worn with a saree), broken down by age group. It covers nine countries: India, the United States, the United Kingdom, the UAE, Canada, Singapore, Malaysia, New Zealand and Australia.

Population figures come from the World Bank and refresh automatically every month. The likelihood figures are estimates, and the dashboard shows every one of them in its Assumptions tables.

## What the dashboard shows

- Total likely buyers, in India and abroad
- Likely buyers outside India, ranked by country
- A breakdown by age group for the selected country
- How the number of women aged 30–64 has changed since 2000
- The assumptions behind every estimate
- **Ask the data:** a chat panel that answers questions such as "Which age group buys the most in Canada?" or "Compare the UK and Australia." Once the AI chat proxy is set up (see [AI chat](#ai-chat-claude)), Claude answers from the dashboard's figures. Until then, or if the proxy is unreachable or has hit its daily limit, the page answers by matching words in the question against the same figures.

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
  data/women_by_age.json     female population by country, year and age group (World Bank)
worker/                      AI chat proxy (Cloudflare Worker) that asks Claude
  src/index.js               request handling, daily spend cap, per-visitor limit
  src/context.js             the data and instructions Claude answers from
  src/limits.js              request checks and cost accounting
  test/context.test.js       checks (npm test)
scripts/
  fetch_population.py        refreshes women_by_age.json from the World Bank
.github/workflows/pages.yml  publishes site/ to GitHub Pages
infra/
  template.yaml              AWS setup (CloudFormation)
  deploy-policy.json         permissions the deploying AWS user needs
deploy.sh                    creates everything on AWS and publishes the site
```

## Hosting on GitHub Pages

The live dashboard is published from `site/` by [.github/workflows/pages.yml](.github/workflows/pages.yml). The workflow runs:

- on every push to `main`
- on the 1st of every month at 01:00 UTC (09:00 Singapore time)
- on demand, from the Actions tab (Run workflow)

Each run fetches the latest World Bank figures first, so the published dashboard stays current. If the fetch fails or looks incomplete, the copy of `women_by_age.json` committed in this repo is published instead. The fresh figures are not committed back; to update the repo's copy, run:

```bash
python scripts/fetch_population.py
```

To view the dashboard on your own computer, serve the `site/` folder with a local web server (for example `python -m http.server -d site`) and open http://localhost:8000. Opening `index.html` directly from disk does not work, because browsers block it from loading the data files.

## AI chat (Claude)

The chat panel can send questions to Claude through a small proxy in [worker/](worker/), which runs as a Cloudflare Worker (free plan is enough).

- The Anthropic API key is stored as a secret in the Worker. It never reaches the browser.
- The Worker loads the dashboard's data files from GitHub Pages and gives Claude the same figures the charts use, with instructions to answer only from them.
- Model: Claude Opus 5.5 at low effort, with Anthropic's server-side fallback turned on in case a request is declined.
- **Daily spend cap:** the Worker adds up the cost of every answer, priced at or above Anthropic's rates, and stops calling Claude once the day's total reaches `DAILY_BUDGET_USD` (default $1.00, resetting at midnight UTC). Each visitor is also limited to `PER_VISITOR_DAILY_QUESTIONS` (default 20) a day. Both are set in [worker/wrangler.toml](worker/wrangler.toml). The counters use Workers KV, which can lag by a few seconds, so a burst of simultaneous questions can go slightly over the cap. Set a monthly spend limit in the Anthropic Console as a hard backstop.
- Only pages listed in `ALLOWED_ORIGINS` can use the proxy.
- When the cap is reached or the proxy can't be reached, the page shows its keyword-matched answer with a short note.

### Setting it up

You need a Cloudflare account and an Anthropic API key (from the Anthropic Console, under API keys). From the `worker/` folder:

```bash
npm install
npx wrangler login                          # opens Cloudflare in your browser
npx wrangler kv namespace create CHAT_KV    # paste the id it prints into wrangler.toml
npx wrangler secret put ANTHROPIC_API_KEY   # paste your key when asked
npx wrangler deploy                         # prints the Worker's address
```

Then set `CHAT_API_URL` near the end of [site/index.html](site/index.html) to the Worker's address and push. GitHub Pages republishes the dashboard with the AI chat turned on.

To change the cap later, edit `DAILY_BUDGET_USD` in `wrangler.toml` and run `npx wrangler deploy` again.

## Hosting on AWS (alternative)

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

The GitHub Pages site is live. The AWS setup has not been deployed yet, and its CloudFormation template has not been checked against AWS. It will be tested on its first deploy.
