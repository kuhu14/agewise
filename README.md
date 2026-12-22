# Agewise

A dashboard that estimates how many women are likely customers for a product, broken down by age group. It covers nine countries: India, the United States, the United Kingdom, the UAE, Canada, Singapore, Malaysia, New Zealand and Australia.

It works in three steps: women likely to wear the product, those of them whose households can afford it, and those who also shop online. By default it shows the last step, likely online buyers, because not every wearer is a buyer.

Population figures come from the World Bank and refresh automatically every month. Online shopping figures come from the World Bank Global Findex, and income figures from national surveys. The likelihood figures and some income shares are estimates, and the dashboard shows every one of them in its Assumptions tables.

**Live dashboard:**

- AWS: https://d23pe8lsq60j7w.cloudfront.net
- GitHub Pages: https://kuhu14.github.io/agewise/

## What the dashboard shows

- **Not every wearer is a buyer:** two filters, both on by default, narrow likely wearers to those who can afford it and those who shop online. A funnel shows each step for India and for the other eight countries, and every figure on the page follows the filters. With both off, the page counts likely wearers.
- **A price setting for India:** enter your price next to "Can afford it" and the share of Indian households that can afford it changes (55% at ₹250, 35% at ₹500, 9% at ₹1,500)
- **India by state:** likely buyers in each of India's 36 states and union territories
- Total likely buyers, in India and abroad
- Likely buyers outside India, ranked by country
- A breakdown by age group for the selected country, with likely buyers drawn against likely wearers (hover for each step)
- How the number of women aged 30–64 has changed since 2000
- The assumptions behind every estimate
- **Ask the data:** a chat panel that answers questions such as "How many can afford it and buy online in India?", "Which age group buys the most in Canada?" or "Compare the UK and Australia." Once the AI chat proxy is set up (see [AI chat](#ai-chat)), an AI model answers from the dashboard's figures. Until then, or if the proxy is unreachable or has hit its daily limit, the page answers by matching words in the question against the same figures.

## How the estimate works

For each country and 5-year age group:

```
likely wearers = women in the target group × likelihood for that age group × uptake factor
```

These likely wearers are then narrowed to buyers (see [From wearers to buyers](#from-wearers-to-buyers)).

- **Women in the target group.** In India this is every woman in the age group. Elsewhere it is women of Indian origin, estimated from the size of the diaspora and its share of women.
- **Likelihood by age** ([site/data/age_likelihood.json](site/data/age_likelihood.json)) is the share of women in each age group likely to buy. It is built from real marriage data: the share of women who have ever married at each age ([NFHS-5, 2019–21](https://dhsprogram.com/pubs/pdf/FR375/FR375_II.pdf), via the DHS Program API; NFHS covers ages 15–49, so 99.5% is assumed from 50 up) × an estimated wear rate for married women (60% at 20–34, 70% at 35–49, 78% from 50), plus 3% of never-married women for occasional wear. The result is 0% under 15, 10% at 15–19, 38% at 20–24, 58% at 30–34, 69% at 35–49 and 78% from 50. The wear rates are the estimated part: no national survey measures them. Trade reports say sarees still dominate among middle-aged and older women and are giving way to salwar kameez and western wear among younger urban women, which is why the rate rises with age.
- **Uptake factor** ([site/data/country_factors.json](site/data/country_factors.json)) scales the likelihood down outside India:

  ```
  uptake = 0.5 × (1 − Punjabi/Sikh share × 0.7) / (1 − 0.03 × 0.7) × (born-in-India share + born-abroad share × 0.6)
  ```

  - **0.5** (estimate): outside India the product is bought mainly for weddings, festivals and other occasions, not everyday use.
  - **Community mix** (measured share, estimated weight): Punjabi and Sikh women mostly wear other traditional dress, so they count at 30%. It is compared with India, where about 3% speak Punjabi (Census 2011), so India stays at 1.
  - **Birthplace** (measured share, estimated weight): women born outside India count at 60%.

  | Country | Punjabi or Sikh | Born in India | Uptake | Sources |
  |---|---|---|---|---|
  | United States | 12% | 66% | 0.40 | ACS language data; Pew (ACS 2023) |
  | United Kingdom | 27% | ~48% | 0.33 | Census 2021: 525,865 Sikhs; about 0.92M born in India |
  | UAE | ~8% | ~100% | 0.48 | Indian embassy and remittance data (indicative) |
  | Canada | 41% | ~75% | 0.33 | Census 2021: 771,790 Sikhs; StatCan language data |
  | Singapore | 3.5% | 35% (estimate) | 0.37 | Census 2020: 12,589 Sikh Indians |
  | Malaysia | ~5% | 7% | 0.31 | Community estimate of ~100K Sikhs; MEA count of non-resident Indians |
  | Australia | 30% | 86% | 0.38 | Census 2021: 239,033 Punjabi speakers, 673,352 born in India |
  | New Zealand | 16% | 73% | 0.40 | Census 2023: 16.4% speak Punjabi, 73% born overseas |

  The same file also holds the diaspora sizes and a **wedding activity** score (1–5) for each country. It is shown for context only and does not change the figures. It scores the estimated number of Indian weddings a year, which is the Indian-origin population × the country's marriage rate (5 = 20K or more, 4 = 10–20K, 3 = 5–10K, 2 = 2–5K, 1 = under 2K):

  | Country | Marriage rate per 1,000 | Est. Indian weddings a year | Score |
  |---|---|---|---|
  | United States | 6.1 (CDC, 2023) | ~32K | 5 |
  | Malaysia | 5.7 (DOSM, 2023) | ~12K | 4 |
  | Canada | 2.6 (2020, latest published, lowered by the pandemic) | ~8K | 3 |
  | United Kingdom | ~4.1 (about 247K marriages in England and Wales, 2022) | ~8K | 3 |
  | Australia | 4.4 (118,353 marriages, 2023, ABS) | ~3.7K | 2 |
  | Singapore | ~6.8 (28,310 marriages, 2023, per resident) | ~2.5K | 2 |
  | New Zealand | 3.58 (Stats NZ, 2023) | ~1K | 1 |
  | UAE | not published (most Indian residents marry in India) | n/a | 5, as the leading destination for Indian weddings held abroad (industry reports) |

  National marriage rates stand in for the Indian community's own rate, which no country publishes.

### From wearers to buyers

[site/data/buyer_filters.json](site/data/buyer_filters.json) narrows the likely wearers above:

```
likely online buyers = likely wearers × share who can afford it × share who shop online (at that age)
```

- **Can afford it:** the share of likely wearers in households with middle incomes or more. India: 35%, from the PRICE ICE 360 survey 2020-21 (about 31% of people in middle-class households earning ₹5–30 lakh a year, about 4% in richer ones). United States: 94% (6% of Indian Americans live in poverty, Pew Research Center, ACS 2022). United Kingdom: 74% (26% of people in Indian households have low income after housing costs, DWP Households Below Average Income, to March 2024). The other six countries publish no such figure for their Indian community, so their shares (55–89%) are estimates.
- **Shops online:** [World Bank Global Findex](https://www.worldbank.org/en/publication/globalfindex), share who used a phone or the internet to buy something online in the past year (indicator `fin26b`). The women's figure is the starting point (India 11.4% in 2024; 53.8–79.6% elsewhere, mostly 2021). It is adjusted by age using Findex's 15–24 and 25+ figures, with women 55 and over assumed to shop online less (estimated settings that keep the 25+ average unchanged). With "Can afford it" on, it is also scaled by the richest 60%'s figure, because better-off women shop online more.

With both filters on, India has about 15.3M likely online buyers out of 316M likely wearers, and the other eight countries about 878K out of 1.6M. Findex measures buying anything online, for all adults or women in the country, not only women of Indian origin. The UAE's figure (26% in 2021) is far below the other high-income countries here and may understate online shopping there.

| Country | Can afford it | Women buying online (Findex) | Likely wearers | Likely online buyers |
|---|---|---|---|---|
| India | 35% | 11.4% (2024) | 316M | 15.3M |
| United States | 94% | 77.7% | 533K | 412K |
| Canada | 89%* | 69.2% | 287K | 179K |
| United Kingdom | 74% | 62.9% | 174K | 80K |
| Australia | 87%* | 79.6% | 79K | 57K |
| Malaysia | 60%* | 53.8% (2024) | 152K | 56K |
| UAE | 55%* | 26.0% | 342K | 54K |
| New Zealand | 85%* | 77.8% | 30K | 21K |
| Singapore | 85%* | 55.2% | 37K | 18K |

\* estimate. Findex years are 2021 unless shown.

**Price (India only).** A household can afford the product if the price is at most 1.2% of its monthly income. That setting is an estimate, chosen so that the default price of ₹500 matches the middle-income line of ₹5 lakh a year. The share of households above each yearly income comes from the PRICE ICE 360 survey 2020-21: about 85% above ₹1.25 lakh, 35% above ₹5 lakh and 4% above ₹30 lakh. Shares in between are interpolated: a straight line from zero income, and a Pareto-style curve between the survey points, since incomes thin out quickly towards the top. Both the setting and the survey points are in `india_price` in `buyer_filters.json`.

| Price | Households in India that can afford it | Likely online buyers in India |
|---|---|---|
| ₹250 | 55% | 23.9M |
| ₹500 (default) | 35% | 15.3M |
| ₹1,500 | 9% | 4.1M |

Abroad the price is a tiny share of income at any realistic level, so it does not change the other countries.

### India by state

[site/data/india_states.json](site/data/india_states.json) splits India's figure across its 36 states and union territories, then scales the results back to India's total. Each state's weight is:

```
population share × Sikh adjustment × share of India's richest X% of households ÷ X × women's internet use ÷ India's 33.3%
```

- **Population share, wealth and internet use** all come from NFHS-5 (2019–21). Wealth is the share of the state's people in India's richest 20% and 40% of households; X is the share who can afford it nationally, so a higher price favours richer states. Internet use is the share of women aged 15–49 who have ever used the internet (from the state fact sheets).
- **Sikh adjustment:** Sikh women count at 30%, as abroad, using Census 2011 shares (Punjab 58%, Chandigarh 8%, Haryana 5%).
- **Each state is assumed to have India's age profile.** Other regional differences in traditional dress, such as in the Northeast or Jammu and Kashmir, are not modelled. Check the state list against your own sense of where the product sells.

At the default price the top states are Maharashtra (2.1M likely online buyers), Uttar Pradesh (1.9M), Tamil Nadu (1.5M), Kerala (1.3M), Rajasthan (1.0M) and Delhi (0.9M).

**Changing the filters' figures.** Each country's row in `buyer_filters.json` has `afford_share` (0–1), with `afford_estimate` and `afford_source` saying where it comes from, and the Findex percentages (`online_women_pct`, `online_young_pct`, `online_older_pct`, `online_richest60_pct`, `online_all_pct`, `online_year`). `senior_online_index` holds the estimated settings for women 55 and over. If you have your own sales or survey data, replace the estimated `afford_share` values first. Delete the file and the page goes back to counting likely wearers, with the filters hidden.

Diaspora sizes and shares of women come from official counts (see Data sources). The wear rates and the three uptake settings are estimates: no public survey measures them, so check them against sales or survey data before using them for real decisions. To model a different product, edit `age_likelihood.json` and `country_factors.json`; `buyer_filters.json` mostly describes the countries rather than the product, so it usually stays.

**Product name** ([site/data/product.json](site/data/product.json)) names the product in a few places: the summary under the heading, the India and abroad tiles, the chart legend and the method notes. The AI chat uses it too. It is currently set to petticoats, so the page says "likely online petticoat buyers", "likely petticoat buyers" or "likely petticoat wearers", depending on the filters. Set `"name"` to `""` (or delete the file) and the whole site uses neutral wording ("likely online buyers").

## Data sources

Female population by age group: [World Bank Open Data](https://data.worldbank.org/), indicators `SP.POP.<band>.FE`, based on UN World Population Prospects. Licensed CC BY 4.0.

Indian-origin population and share of women, by country (each row in `country_factors.json` also has a `source` field):

| Country | Indian-origin people | Source |
|---|---|---|
| United States | 5.2M | US Census Bureau, American Community Survey 2023 (alone or in combination), via [Pew Research Center](https://www.pewresearch.org/race-and-ethnicity/fact-sheet/asian-americans-indians-in-the-u-s/) |
| United Kingdom | 1.93M | Census 2021/22. England and Wales 1,864,318 ([ethnicity facts and figures](https://www.ethnicity-facts-figures.service.gov.uk/uk-population-by-ethnicity/national-and-regional-populations/population-of-england-and-wales/latest/), 50.0% women); Scotland 52,951; Northern Ireland 9,881 |
| United Arab Emirates | 4.34M | [India's Ministry of External Affairs](https://www.mea.gov.in/population-of-overseas-indians.htm), Jan 2026. Share of women (36%) is the UAE-wide World Bank figure |
| Canada | 3.25M | Ministry of External Affairs, Jan 2026 (includes arrivals since the 2021 census) |
| Singapore | 362K | [Census of Population 2020](https://data.gov.sg/datasets/d_2276c3554f188c542b565cb45be3f1b9/view), Indian residents, 48.8% women |
| Malaysia | 2.15M | DOSM 2024 (Indians are 6.5% of 30.7M citizens) plus 152,370 non-resident Indians (Ministry of External Affairs) |
| Australia | 846K | Ministry of External Affairs, Jan 2026 (matches the ABS India-born estimate); 46.2% women among India-born ([Census 2021](https://www.abs.gov.au/census/find-census-data/quickstats/2021/7103_AUS)) |
| New Zealand | 292K | Census 2023, Indian ethnic group |

Shares of women for the United States, Canada, Malaysia and New Zealand are estimates (48–49%): the published figures found for them have no split by sex.

Buyer filters (`buyer_filters.json`; each country also has an `afford_source` field):

| Figure | Source |
|---|---|
| Online shopping, by country | [World Bank Global Findex](https://www.worldbank.org/en/publication/globalfindex) (2021; 2024 for India and Malaysia), indicator `fin26b`: women (`.1`), ages 15–24 (`.3`), ages 25+ (`.4`), richest 60% (`.8`), via the World Bank API |
| Can afford it, India | PRICE ICE 360 survey 2020-21, as reported by [ThePrint](https://theprint.in/india/middle-class-set-to-boom-in-india-avg-household-income-to-be-rs-20l-year-by-2047-finds-price-survey/1657450) and [Business Standard](https://business-standard.com/finance/personal-finance/india-s-super-rich-households-will-rise-by-5-times-to-9-1-million-by-2030-123070600278_1.html) |
| Can afford it, United States | [Pew Research Center](https://www.pewresearch.org/fact-sheet/asian-americans-indians-in-the-u-s/), ACS 2022: 6% of Indian Americans live in poverty |
| Can afford it, United Kingdom | DWP Households Below Average Income, via [GOV.UK Ethnicity facts and figures](https://www.ethnicity-facts-figures.service.gov.uk/work-pay-and-benefits/pay-and-income/people-in-low-income-households/latest): 26% of people in Indian households have low income after housing costs |
| India by state | NFHS-5 (2019–21), IIPS and ICF: population and wealth quintiles via the [DHS Program API](https://api.dhsprogram.com/); women's internet use from the [state fact sheets](https://dhsprogram.com/pubs/pdf/OF43/NFHS-5_India_and_State_Factsheet_Compendium_Phase-I.pdf). Sikh shares: Census of India 2011 |
| Can afford it, other countries | Estimates (no published figure for the Indian community); Canada's draws on [Statistics Canada](https://www150.statcan.gc.ca/n1/pub/89-657-x/89-657-x2025007-eng.htm) |

## Project layout

```
site/
  index.html                 the dashboard (a single page, charts drawn with D3)
  data/age_likelihood.json   likelihood by age group
  data/buyer_filters.json    who can afford it (with India's price rule) and who shops online, by country
  data/india_states.json     population, wealth and internet use for India's states (NFHS-5)
  data/country_factors.json  diaspora sizes, wedding scores and uptake factors
  data/product.json          optional product name; empty means neutral wording
  data/women_by_age.json     female population by country, year and age group (World Bank)
worker/                      AI chat proxy
  src/chat.js                shared core: checks, limits, the call to the AI model
  src/aws.js                 AWS Lambda version (DynamoDB counters, Gemini or Amazon Nova)
  src/gemini.js              asks Google Gemini
  src/bedrock.js             asks Amazon Nova on Amazon Bedrock
  src/index.js               Cloudflare Worker version (KV counters, Claude)
  src/claude.js              asks Claude through the Anthropic API
  src/context.js             the data and instructions the AI answers from
  src/limits.js              request checks and cost accounting
  test/                      checks (npm test)
scripts/
  fetch_population.py        refreshes women_by_age.json from the World Bank
.github/workflows/pages.yml  publishes site/ to GitHub Pages
infra/
  template.yaml              AWS setup (CloudFormation)
  deploy-policy.json         permissions the deploying AWS user needs
deploy.sh                    builds and deploys everything to AWS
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

To view the dashboard on your own computer, serve the `site/` folder with a local web server (for example `python -m http.server 8765 -d site`) and open http://localhost:8765. Opening `index.html` directly from disk does not work, because browsers block it from loading the data files.

## AI chat

The chat panel sends questions to an AI model through a small proxy in [worker/](worker/). The proxy runs either on AWS (deployed with the rest of the AWS setup below) or as a Cloudflare Worker, and both versions share the same core ([worker/src/chat.js](worker/src/chat.js)):

- **On AWS** the chat uses **Google Gemini** (`gemini-flash-lite-latest`, Google's alias for its current Flash-Lite model, which answers in a few seconds) on Gemini's free tier. If it is busy, rate-limited or slow, the same question goes to `gemini-flash-latest`, which has its own free limits. The data the AI reads includes ready-ranked age groups and growth figures, so the lighter model does not have to work them out. The API key comes from Google AI Studio and is kept in SSM Parameter Store. The free tier costs nothing but limits requests per minute and per day, and Google may use free-tier requests to improve its products.
- The AWS version can use **Amazon Nova Lite** on Amazon Bedrock instead (deploy with `AiProvider=bedrock`). That needs no API key, because the chat Lambda's IAM role may call the model, and is billed to the AWS account. New AWS accounts can have very low Bedrock daily token quotas; check Service Quotas before switching.
- **On Cloudflare** the chat uses Claude Opus 5.5 at low effort, with Anthropic's server-side fallback turned on. That needs an Anthropic API key with paid credits (roughly 1–4 US cents a question), kept as a Worker secret.
- The proxy loads the dashboard's data files and gives the model the same figures the charts use, with instructions to answer only from them. That includes all three steps (likely wearers, can afford it, likely online buyers) by country and age group, the income and online shopping figures behind them, India's price rule with the share who can afford it at several prices, and India's state ranking. The AI uses the default price of ₹500. Questions about customers or the market are answered with likely online buyers unless the visitor asks about wearers or affordability. The AI does not see which filters the visitor has switched on.
- Counts in the AI's answers are rounded the way the dashboard shows them (15.3M, 412K), even if the model copies an exact figure.
- **Daily spend cap:** the proxy adds up the cost of every answer, priced at or above the provider's rates, and stops calling the model once the day's total reaches the budget (default $1.00, resetting at midnight UTC). Each visitor is also limited to 20 questions a day. On AWS the counters are in DynamoDB and exact; on Cloudflare they are in Workers KV, which can lag, so a burst of questions can go slightly over.
- Browsers can use the chat only from the dashboard's own pages (CORS).
- When the cap is reached or the proxy can't be reached, the page shows its keyword-matched answer with a short note.

## Deploying to AWS

[infra/template.yaml](infra/template.yaml) creates the following in `ap-south-1` (Mumbai):

- A private S3 bucket holding the site, served worldwide over HTTPS through CloudFront
- A Lambda function (Python 3.13) that fetches the World Bank data and writes `data/women_by_age.json`. If the data comes back incomplete, it keeps the previous file instead of overwriting it.
- An EventBridge schedule that runs it at 09:00 Singapore time on the 1st of every month
- The AI chat: an API Gateway HTTP API, a Node.js Lambda, and a DynamoDB table for the daily counters

AWS costs, including the AI chat, should stay around $1 a month at light traffic, and the chat is capped as above. AWS Free Tier credits cover these costs while they last.

### Steps

1. **Give the deploying AWS user its permissions.** Open [infra/deploy-policy.json](infra/deploy-policy.json) and replace every `YOUR_ACCOUNT_ID` with your 12-digit AWS account number. As an AWS admin, in the IAM console: Policies → Create policy → JSON, paste the file, name it `agewise-deploy` and create it. Then Users → *the deploying user* → Add permissions → Attach policies directly → tick `agewise-deploy` → Add permissions. (It is too long for an inline policy.)
2. **Store a Gemini API key in AWS**, encrypted. Create a free key at https://aistudio.google.com (Get API key), then run this in your own terminal, not in chats or files. `MSYS_NO_PATHCONV=1` stops Git Bash from turning the parameter name into a Windows path:

   ```bash
   MSYS_NO_PATHCONV=1 aws ssm put-parameter --region ap-south-1 --name /agewise/gemini-api-key --type SecureString --value "PASTE-YOUR-KEY"
   ```
3. **Sign in as the deploying user** in Git Bash, for example with a separate profile: `aws configure --profile agewise`, then `export AWS_PROFILE=agewise`. Check with `aws sts get-caller-identity`.
4. **Deploy.** With Node.js and the AWS CLI installed, from this folder in Git Bash:

   ```bash
   ./deploy.sh
   ```

   The script checks the key is stored, builds and tests the chat function, creates or updates every AWS resource, uploads the dashboard, loads the first month of data, and prints two addresses: the dashboard (`https://….cloudfront.net`) and the chat API. The first run takes 5–15 minutes, mostly while CloudFront sets up.
5. **Optional: use the AWS chat on GitHub Pages too.** Set `CHAT_API_URL` near the end of [site/index.html](site/index.html) to the chat API address and push. The AWS copy of the page is set automatically.

If the chat replies that it is not set up correctly, check the Gemini key is stored under `/agewise/gemini-api-key`. A replaced key is picked up within about 15 minutes, as the function is recycled; redeploying picks it up at once.

To change the daily budget, run the deploy again with a new value:

```bash
aws cloudformation deploy --region ap-south-1 --stack-name agewise --template-file infra/packaged.yaml --capabilities CAPABILITY_IAM --parameter-overrides DailyBudgetUsd=2.00
```

## Cloudflare alternative for the chat

If you would rather not use AWS for the chat, the same proxy runs as a Cloudflare Worker, asking Claude instead of Amazon Nova (Cloudflare's free plan is enough; Anthropic API usage is paid). From the `worker/` folder:

```bash
npm install
npx wrangler login                          # opens Cloudflare in your browser
npx wrangler kv namespace create CHAT_KV    # paste the id it prints into wrangler.toml
npx wrangler secret put ANTHROPIC_API_KEY   # paste your key when asked
npx wrangler deploy                         # prints the Worker's address
```

Then set `CHAT_API_URL` in [site/index.html](site/index.html) to the Worker's address and push. The limits are in [worker/wrangler.toml](worker/wrangler.toml).

## Status

- The dashboard is live on AWS (https://d23pe8lsq60j7w.cloudfront.net, `ap-south-1`, served through CloudFront) and on GitHub Pages (https://kuhu14.github.io/agewise/). The data and the monthly refresh work on both.
- Both copies have the buyer filters (can afford it, shops online), the India price setting and the India state view. The AI chat answers from the same figures.
- Both copies send chat questions to the AWS chat (https://cmn2s1fr5i.execute-api.ap-south-1.amazonaws.com), which asks Google Gemini.
