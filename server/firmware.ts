// The firmware this editor is pinned to: vendor/FIRMWARE.json, written by scripts/vendor.sh from a tracker-ff release tag. This is the
// only place that file is read. The build (scripts/build.ts), the server, the page (through /api/engines) and test/sync.test.ts use it.
import { readFileSync } from "node:fs"
import { join } from "node:path"

export type Firmware = {
  name: string
  /** release tag, e.g. tracker-ff-v1.1.0, or for a pre-release the pin rc:<commit>@<branch> (scripts/firmware-pin) */
  tag: string
  /** set for a pre-release pin only: the firmware commit and the branch it is on. Release and publish paths refuse it (assertReleasable) */
  rc: { commit: string; branch: string } | null
  /** e.g. 1.1.0 */
  version: string
  commit: string
  tagObject: string
  commitDate: string
  /** "tracker-ff 1.1.0" */
  label: string
  /** every engine of the firmware: built in and plugin (engines.mk SYNTH_ENGINES_ALL and SYNTH_ENGINES_EXT), in the order of engine_list.h */
  engines: string[]
  defaultEngines: string[]
  /** the engines of the release image */
  releaseEngines: string[]
  /** in the firmware tree and the editor, not in the release image */
  notInRelease: string[]
  /** plugin engines the firmware's engine_list.h does not list (ALCO in 1.4.0): the device adds them at run time with the numbers of their .plg,
   * the editor's wasm host with these (their engines/engines.json row) */
  /** engines the editor adds on top of the tag (scripts/firmware-overlay.py): public, no native build, only the wasm host plays them (OXIDE) */
  runtimeOnly?: string[]
  unlisted: { name: string; id: string; stored: number; patchEngine: number; typeId: number }[]
  /** the engines built into the firmware image (engines.mk SYNTH_ENGINES_ALL, the stock six); the rest of `engines` are card plugins */
  builtinEngines: string[]
  /**
   * The public module repository of the OpenTracker 3.x engines (tracker-engines-os), at the tag and commit the firmware tag pins in
   * engines/external.lock.json: their engine tables and DSP are vendored from it and compiled into the native host.
   */
  modules: {
    repo: string
    tag: string
    commit: string
    engines: string[]
    /** relative to vendor/poly */
    files: string[]
    /** SDK files of the module repository (sdk/files/) that differ from the firmware's: the editor compiles against the firmware's */
    sdkDrift?: string[]
  }
  /**
   * The closed source engines: the clean-room PHZ and PLK, our own code. They run as runtime modules built from a release tag of their own repository
   * (the "engines" set that modules.lock.json pins), their source is not in this repository. The native host is built without the files listed here.
   */
  private: {
    repo: string
    tag: string
    commit: string
    /** one engine built from a later commit than the tag (PLK 1.1, the PLK of the tracker-ff 1.2.0 release zip), modules.lock.json "overrides" */
    override: { engine: string; commit: string; version: string; wasm_sha256: string; plg_sha256: string } | null
    /** engine names */
    engines: string[]
    /** relative to vendor/poly */
    files: string[]
  }
  /** the sources the host compiles, relative to vendor/poly */
  sources: string[]
}

/**
 * A pre-release pin (vendor/FIRMWARE.json "rc") is for local work only. Every release or publish path (the release server, the static site build)
 * calls this first: it throws for an rc pin unless POLY_ALLOW_RC=1 is set (a local check that never publishes, the workflows never set it) or
 * the caller is bun test.
 */
export function assertReleasable(fw: { rc?: unknown; label: string; tag: string } = firmware, what = "a release build") {
  // bun test (NODE_ENV test) exercises release mode in process: allowed there unless POLY_ALLOW_RC=0 (test/sync.test.ts checks the refusal)
  const allowed = process.env.POLY_ALLOW_RC === "1" || (process.env.NODE_ENV === "test" && process.env.POLY_ALLOW_RC !== "0")
  if (fw.rc && !allowed)
    throw new Error(`${what} needs a tracker-ff release tag, the pin is the pre-release ${fw.tag} (${fw.label}): set the tag in scripts/firmware-pin and run scripts/vendor.sh (POLY_ALLOW_RC=1 only for a local check)`)
}

export const firmwareFile = join(import.meta.dir, "../vendor/FIRMWARE.json")
export const firmware: Firmware = JSON.parse(readFileSync(firmwareFile, "utf8"))
/** every engine only the wasm host plays: the closed source ones and the public run time only ones (OXIDE) */
export const WASM_ENGINES: readonly string[] = [...firmware.private.engines, ...(firmware.runtimeOnly ?? [])]

/**
 * Engines the host builds and the API still serves that the page does not offer. /api/engines leaves them out of the engine list and out of
 * the firmware info too, whatever the Strict toggle says. Empty since tracker-ff 1.2.0: Hand-Type is in the release set.
 */
export const HIDDEN_ENGINES: readonly string[] = []

/** What the page needs: no source list, and no name of a hidden engine. */
export function firmwareInfo(release = false) {
  const { sources: _sources, ...rest } = firmware
  const shown = (names: string[]) => names.filter((n) => !HIDDEN_ENGINES.includes(n))
  if (release) { // the release build names nothing but the tag: no module pins, no engine the release image leaves out
    const { private: _p, modules: _m, notInRelease: _n, ...r } = rest
    return { ...r, engines: shown(r.releaseEngines), defaultEngines: shown(r.defaultEngines).filter((n) => r.releaseEngines.includes(n)), releaseEngines: shown(r.releaseEngines), matches: `matches ${firmware.label}` }
  }
  return { ...rest, engines: shown(rest.engines), defaultEngines: shown(rest.defaultEngines), releaseEngines: shown(rest.releaseEngines), notInRelease: shown(rest.notInRelease), matches: `matches ${firmware.label}` }
}
