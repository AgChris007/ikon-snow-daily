#!/bin/sh
# Preview copy without saved storage, offline worker or install files.
set -e; cd "$(dirname "$0")"; rm -rf preview; mkdir -p preview/data preview/icons
cp site/app.js site/styles.css preview/; cp store.preview.js preview/store.js; cp site/data/latest.json preview/data/; cp site/icons/icon.svg preview/icons/
sed 's|<link rel="manifest"[^>]*>||; s|<link rel="apple-touch-icon"[^>]*>||' site/index.html > preview/index.html
