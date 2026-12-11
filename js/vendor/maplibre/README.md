# MapLibre GL JS 6.22.0

The map of the delivery app when it turns with the van (`js/entregas/map-gl.js`):
it draws the streets itself, from their shapes, so they can be turned and
tilted with every name still the right way up. Copied as published, with
nothing changed but two file names, from the npm package `maplibre-gl@6.22.0`
(sha1 of the tarball `178ead1a32db1d91dea4992429e3d660bb5cb31e`):

- `maplibre-gl.js` — `dist/maplibre-gl.mjs`, the ES-module build
- `maplibre-gl-worker.js` — `dist/maplibre-gl-worker.mjs`, what it runs off the
  page's own thread; `map-gl.js` tells the library where this file is
- `maplibre-gl.css` — `dist/maplibre-gl.css`
- `LICENSE.txt` — BSD 3-Clause

Named `.js` so the site and the service worker treat them as the app code
they are. The last line of each script names a source map that is not copied:
it is a comment, and only a browser's developer tools would ever ask for it.

Kept in the repository, not loaded from a CDN: there is no build step here,
and the app has to open on a farm road with no signal (the service worker
keeps these files with the rest of the app). Nothing loads them until the
«Entregar» screen is opened on a phone that can use them; a phone that cannot
never asks for them, and gets the other map (`js/vendor/leaflet`).

To update: replace the files from a newer `maplibre-gl` package, read what
changed in the calls `map-gl.js` makes, and run the end-to-end tests
(`tests/e2e/run.sh gira.e2e.mjs`, and the rest).
