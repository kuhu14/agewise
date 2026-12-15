"""Fetch female population by age band from the World Bank and write site/data/women_by_age.json.

Same logic as the AWS refresh Lambda in infra/template.yaml. Refuses to overwrite the
file if any country comes back incomplete. Usage: python scripts/fetch_population.py
"""
import datetime, json, pathlib, sys, time, urllib.request

COUNTRIES = ["IND", "USA", "GBR", "ARE", "CAN", "SGP", "MYS", "NZL", "AUS"]
BANDS = ["0004", "0509", "1014", "1519", "2024", "2529", "3034", "3539", "4044",
         "4549", "5054", "5559", "6064", "6569", "7074", "7579", "80UP"]
OUT = pathlib.Path(__file__).resolve().parent.parent / "site" / "data" / "women_by_age.json"


def label(b):
    return "80+" if b == "80UP" else f"{int(b[:2])}-{int(b[2:])}"


def get(url):
    for i in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "petticoat-dashboard-refresh"})
            return json.load(urllib.request.urlopen(req, timeout=60))
        except Exception:
            if i == 3:
                raise
            time.sleep(5 * (i + 1))


def main():
    rows = []
    for b in BANDS:
        url = ("https://api.worldbank.org/v2/country/" + ";".join(COUNTRIES) +
               f"/indicator/SP.POP.{b}.FE?format=json&date=2000:2035&per_page=2000")
        data = get(url)
        for r in (data[1] if len(data) > 1 and data[1] else []):
            if r["value"] is None:
                continue
            rows.append({"country": r["country"]["value"], "iso3": r["countryiso3code"],
                         "year": int(r["date"]), "age_band": label(b),
                         "band_start": int(b[:2]), "women": int(round(r["value"]))})
    latest = {}
    for r in rows:
        latest[r["iso3"]] = max(latest.get(r["iso3"], 0), r["year"])
    for c in COUNTRIES:
        n = sum(1 for r in rows if r["iso3"] == c and r["year"] == latest.get(c))
        if n != len(BANDS) or latest.get(c, 0) < 2025:
            sys.exit(f"Incomplete data for {c}: {n} bands, latest {latest.get(c)}; file not replaced")
    rows.sort(key=lambda r: (r["iso3"], r["year"], r["band_start"]))
    body = {"fetched": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
            "source": "World Bank API, SP.POP.<band>.FE (UN World Population Prospects)",
            "rows": rows}
    OUT.write_text(json.dumps(body), encoding="utf-8")
    print(f"Wrote {len(rows)} rows to {OUT}; latest year by country: {latest}")


if __name__ == "__main__":
    main()
