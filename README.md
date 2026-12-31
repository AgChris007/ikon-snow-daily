# Ikon Snow Daily
- `npm ci && npx playwright install chromium`, then `npm run ingest -- --force` pulls all five reports now. Without `--force` it runs once a day after 8 AM Mountain.
- `npm run serve` opens the app at http://localhost:8080. `npm test` checks the parsers.
- `ingest/resorts.mjs` holds links, major lifts and travel notes. Review it once a season.
- `.github/workflows/daily.yml` pulls daily and publishes to GitHub Pages (Settings > Pages > Source: GitHub Actions). Not yet run.
- `build-preview.sh` makes a preview copy without saved favorites, offline mode or install.
