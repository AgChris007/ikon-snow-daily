# Ikon Snow Daily
- `npm ci && npx playwright install chromium`, then `npm run ingest -- --force` pulls every report now. The scheduled runs (about 7 AM, 1 PM and 10 PM Central) always use `--force`. Each has a backup about 30 minutes later that stops if the data is under 90 minutes old. Without it, a run re-reads only resorts not yet finished for the day, after 8 AM Mountain. `--only=alta,taos` limits it.
- `npm run serve` opens the app at http://localhost:8080. `npm test` checks the parsers.
- `ingest/resorts.mjs` holds links, major lifts and travel notes. Review it once a season.
- `.github/workflows/daily.yml` pulls three times a day and publishes to GitHub Pages (Settings > Pages > Source: GitHub Actions).
- `build-preview.sh` makes a preview copy without saved favorites, offline mode or install.
