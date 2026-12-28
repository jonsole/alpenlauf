# Game check — Alpenlauf

Date: 2026-12-28

## Environment

- Node: v24.22.1 (README needs Node 22 or newer). OK.
- No packages installed; the tests need none.

## Unit and simulation tests

Command: `npm test` in the repo root.

Result: exit code 0. All five test scripts passed:

- `tests/save.mjs`: Saved games: all checks passed
- `tests/meter.mjs`: Frame times: all checks passed
- `tests/pace.mjs`: Sharpness: all checks passed
- `tests/cull.mjs`: Culling: all checks passed (24% of buildings and pylons are behind a mountain)
- `tests/run.mjs`: skied all 12 pistes from top to village and checked snow types, tricks, pipe and terrain. Output ends with `All checks passed`.

## Static server check

Command: `python3 -m http.server 8123 --directory dist` (background, then stopped).

Results:

- `GET /`: 200, 7338 bytes, HTML title `Alpenlauf`
- `GET /src/main.js`: 200, 34089 bytes
- `GET /vendor/three.module.min.js`: 200, 338908 bytes

The server was stopped after the check.

## Not checked

- Browser test suite (`npm run test:browser`): not run, because it needs Playwright and a Chromium download, which the assignment excluded.
- No visual or gameplay check in a real browser was done. WebGL rendering is unverified here.

## Conclusion

The indexed code is the working v0.4.0 Alpenlauf game. Its non-browser tests pass, and the built site under `dist` is served correctly over HTTP. Browser rendering was not tested.
