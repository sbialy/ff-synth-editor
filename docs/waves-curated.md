# Curated wave set in the editor (branch waves-curated)

2026-11-18, round 2. Status: done, merged locally into `release/fw-1.4.0` with `--no-ff` if the verification below is green, never pushed.

Firmware side: branch `waves-curated` in the firmware repository (commits 94052ff1 and 47297011), report `ref/waves-curated.md` there. Display words are the firmware's: value 0 = `Sine`, past the list = `Missing`, a stored path not in the set = `? <name>`, no usable wave set = the two rows are not listed.

## What the editor does now

1. **Bundle.** `public/waves/` holds exactly the 143 AKWF-FREE waves (CC0 1.0) of the firmware manifest, flat, with `MANIFEST.txt` (sha256), `AKWF-LICENSE.txt` and `README.txt`. The static Pages build copies `public/`, so the public site has them too. `public/waves.js` `loadWaveSet` checks size and sha256 of every file against the manifest and sorts by path in byte order, the order the firmware uses, so File value k means the same file in both. `NOTICE.md` has the AKWF-FREE row.
2. **Names.** ALCO A File and B File are drop-downs of wave base names (`public/app.js`, `waveLabel` in `public/waves.js`, same stem and 20 character cut as the firmware label). No number is ever shown. When the set cannot be read the two rows are not listed. A File is disabled while the oscillator type (A Wave, B Wave) is not Wave. Randomize hands both to the frozen algorithm as locked, so every other parameter keeps what its seed always gave, and picks the files itself in `public/wavepick.js` (an own stream of the same seed, kind 3, key = the parameter slot): only for an oscillator whose type is Wave after the roll, never for a locked control or a switched off section, at Amount A the file changes when `r * 100 < A * 65536` (A = 100 always). Roll codes made before this locked both files and still leave them alone.
3. **Field 101.** The host JSON carries an optional `waves` array `[{param, path, index}]` (`patchToJson` and `jsonToData` in `host/poly_host.cpp`), written by the firmware codec the editor already vendors. A reference is in force only while the value equals its `index`. Picking a wave in the editor writes its path next to the value, history and undo carry it. Load then save of a firmware-written patch is byte identical (`test/waves.test.ts`, fixtures in `test/fixtures/waves/`).
4. **PLUG_EXT_FILES.** `host/modules.cpp` answers `host->query(PLUG_EXT_FILES)` with a files service over an in memory copy of the bundled set (`count`, `name`, `read_wave`, `wave_ref`, `read_path`, `next_path`, `read_path` falls back to `/Waves/<basename>`). The wasm export `ffm_waves_load` hands the set over. `ffmService()` runs the engines' `service` call on the main thread after render setup and on `live.open`, `live.param` and `live.patch`. The same code serves the server wasm host (`server/wasm-host.ts`, ALCO runs there), the static page (`pages/static-api.ts`) and the AudioWorklet (`pages/worklet-static.js`). The server serves `/waves/<name>` for the page.
5. **Screenshot.** `docs/screenshots/alco-waves.png` (A File = AKWF_0451, B File = AKWF_0151), made by `scripts/screenshot-waves.ts`.

## Differences from the brief

- The brief says to bump the ALCO pin to 1.1.1 (`engines-v1.4.2`). `modules.lock.json` already pins `engines-v1.4.3` (41955dbf), whose `alco.wasm` is ALCO 1.1.1 (`alco.json` version 1.1.1, `engines-v1.4.2` is an ancestor of `engines-v1.4.3`). The note of round 1 (finding 3, ALCO 1.1.0) was stale. No pin change was needed.

## Tests

- `test/waves.test.ts` (17): manifest and sha256, list order, labels, round trip against firmware-written fixtures (plain, ref, missing), renders through the wasm host: index 5 equals its path equals the subfolder path with value 0 bit for bit, no file, 144, 1024 and a missing path give the sine, a stale reference plays the value's file.
- `test/page.test.ts`: ALCO names, rows hidden when `waves/MANIFEST.txt` is blocked (72 params), readout test knows the wave rows.
- `test/pages.test.ts`: static site ALCO test.
- Verification: `env POLY_FPCONTRACT=off POLY_OT224_PERC=/nonexistent bun test`.
- Static build: `POLY_ALLOW_RC=1 bun scripts/pages.ts <dir> --modules build/modules` builds (146 files in `waves/`). The rc pin refuses a release build without `POLY_ALLOW_RC=1` until the tracker-ff-v1.4.0 tag exists.

## Limits

- There is no render from a real device to compare with. Parity is internal: the wasm host plays the index route and the path route bit identically, and the sine fallbacks match. The existing "runtime vs linked" parity test in `private-engines.test.ts` is skipped without the private source.
- The screenshot is of the server page. The static page is covered by a test, not by a screenshot.
- The modules page (`public/modules-worklet.js`) does not attach the wave set.
- The firmware's cycle view still draws the index route for a named patch.
