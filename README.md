# Slqnts-skyrim-port-but-with-an-autoloader
Slqnts skyrim port (all credits go to him and bethesda) but with an autoloader. This version is special version, not the legacy one.

How this works is that this autoloader finds the split files (20mb), merges them into one complete file, and then it gives it to the browser and then it reads it and you can play.

All credits go to slqnt and bethesda, i am not affiliated with them in any way.

Go follow slqnt, this is his github user:https://github.com/slqntdevss

have fun.

Also, if you wanna host on static sites, idgaf, just make sure to download this repo WITH git lfs

## GitHub Pages

**https://damonrosshutchins-boop.github.io/Slqnts-skyrim-port-but-with-an-autoloader/**

Every push to `main` publishes the page with `.github/workflows/pages.yml`. Two GitHub Pages limits shape how the build works:

- A published Pages site may be no larger than 1 GB, and the game data is ~15 GB. `scripts/build-pages.mjs` therefore publishes only the page itself (`index.html`, both wasm builds, `files/data`, ~253 MB) and rewrites every part in `files/skyrim-files/manifest.json` to an absolute `raw.githubusercontent.com` URL. `skyLocal` already accepts absolute part URLs, so the page streams whatever game file the engine asks for and caches it in IndexedDB.
- Pages cannot send `COOP`/`COEP` headers, so `SharedArrayBuffer` is unavailable and the threaded build cannot start. The published copy of `files/launch.js` is patched to `mt:null` to force the single-threaded build.

It needs Chrome or Edge 137+ (WebAssembly JSPI) and WebGPU, the same as running `serve.py` locally. `raw.githubusercontent.com` is a file host rather than a real CDN, so heavy use can be rate limited; move the parts anywhere that sends CORS headers and supports range requests, then point `RAW_BASE` in `scripts/build-pages.mjs` there.

`node scripts/build-pages.mjs` writes the artifact to `_site/` locally; the Actions log prints the published size.
