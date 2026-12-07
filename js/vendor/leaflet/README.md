# Leaflet 1.9.4

The map of the delivery app (`js/entregas/map.js`). Copied as published, with
nothing changed, from the npm package `leaflet@1.9.4`
(sha1 of the tarball `23fae724e282fa25745aff82ca4d394748db7d8d`):

- `leaflet-src.esm.js` — `dist/leaflet-src.esm.js`, the ES-module build
- `leaflet.css` — `dist/leaflet.css`
- `LICENSE` — BSD 2-Clause

Kept in the repository, not loaded from a CDN: there is no build step here,
and the app has to open on a farm road with no signal (the service worker
keeps these files with the rest of the app). Its marker images are not
copied: the app draws its own pins.

To update: replace the three files from a newer `leaflet` package and run the
end-to-end tests (`tests/e2e/run.sh entregas.e2e.mjs`).
