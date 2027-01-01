# Ikon Snow Daily
- `npm ci && npx playwright install chromium`, then `npm run ingest -- --force` pulls every report now. The scheduled runs (about 7 AM, 1 PM and 10 PM Central) always use `--force`. Each has a backup about 30 minutes later that stops if the data is under 90 minutes old. Without it, a run re-reads only resorts not yet finished for the day, after 8 AM Mountain. `--only=alta,taos` limits it.
- `npm run serve` opens the app at http://localhost:8080. `npm test` checks the parsers.
- `ingest/resorts.mjs` holds links, major lifts and travel notes. Review it once a season.
- `.github/workflows/daily.yml` pulls three times a day and publishes to GitHub Pages (Settings > Pages > Source: GitHub Actions).
- `build-preview.sh` makes a preview copy without saved favorites, offline mode or install.
- `site/facts.js` holds acreage, ski patrol numbers, trail map links, parking and directions. Review it once a season, patrol numbers first.
- Manual refresh: the button in the app starts `daily.yml` with a GitHub token kept only in that browser (this repo, Actions read and write). The app and the workflow both refuse if the data is under an hour old. To run sooner: `gh workflow run daily.yml -f override=true`.
- Saved trail maps live only in the browser's `trailmaps-v1` cache. They are never copied into this repo.
- The site has two views, List and Map. Tapping a list row or a pin opens the same resort details (`details()` in `site/app.js`). Theme, manual refresh setup, favorites backup and data notes are in Settings.
