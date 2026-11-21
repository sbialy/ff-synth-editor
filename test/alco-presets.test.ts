// The built-in presets of ALCO (presets/presets.json -> presets/Patches/ALCO/*.patch, scripts/make-presets.ts), ported from the local 1.3 build and written
// again with the 74 parameter layout of ALCO 1.1.1 (the tracker-ff 1.4.0 set), all through the editor's own wasm host and the installed ALCO module:
//  - every preset names only parameters ALCO 1.1.1 has, inside their ranges
//  - the .patch files on disk are what the source writes, they load through the firmware's codec as ALCO with the source's values
//  - both servers list them in the stock list (GET /api/stock), read-only, and no server offers them as a folder
// Skipped where the wasm host or the ALCO module is not installed (bun scripts/modules.ts).
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { builtinPresets, startServer } from "../server/index"
import { outDir } from "../scripts/build-wasm"
import { buildPatch, openHost } from "../scripts/alco-lib"
import type { WasmHost } from "../server/wasm-host"

const root = join(import.meta.dir, "..")
const patchDir = join(root, "presets/Patches/ALCO")
const haveHost = existsSync(join(outDir("runtime"), "poly.mjs")) && existsSync(join(root, "build/modules/index.json"))
const src = JSON.parse(readFileSync(join(root, "presets/presets.json"), "utf8"))
const presets: Record<string, Record<string, number>> = src.ALCO
const info = JSON.parse(readFileSync(join(root, "presets/alco-info.json"), "utf8"))

test("the source holds ALCO only, every preset described, one .patch file each, nothing else in the folder", () => {
  expect(Object.keys(src).filter((k) => !k.startsWith("_"))).toEqual(["ALCO"])
  const names = Object.keys(presets)
  expect(names.length).toBe(34)
  expect(Object.keys(info).sort()).toEqual([...names].sort())
  expect(readdirSync(patchDir).sort()).toEqual(names.map((n) => n + ".patch").sort())
  expect(readdirSync(builtinPresets)).toEqual(["ALCO"])
})

describe.skipIf(!haveHost)("through the wasm host", () => {
  let w: WasmHost
  let meta: Record<string, any>
  beforeAll(async () => { w = await openHost(); meta = w.request({ cmd: "meta", engine: "ALCO" }) }, 120_000)

  test("ALCO 1.1.1 has the 74 parameter layout and every preset maps onto it", () => {
    expect(meta.params.length).toBe(74)
    for (const [name, p] of Object.entries(presets)) expect(() => buildPatch(meta, name, p)).not.toThrow()
  })

  test("each .patch file loads as ALCO with the values the source gives", () => {
    for (const [name, p] of Object.entries(presets)) {
      const want = buildPatch(meta, name, p)
      const r = w.request({ cmd: "load", path: join(patchDir, name + ".patch"), engine: "ALCO" })
      expect(r.patch?.engine).toBe("ALCO")
      expect(r.patch.values.length).toBe(74)
      for (let i = 0; i < 74; i++) expect(Math.fround(r.patch.values[i])).toBe(Math.fround(want.values[i]))
    }
  })
})

describe("the ALCO presets in the stock list", () => {
  let s: Awaited<ReturnType<typeof startServer>>
  beforeAll(async () => { s = await startServer({ port: 0, dir: "" }) }, 300_000)
  afterAll(() => s?.stop())
  test("no server offers them as a folder any more (a save could land in the repo), the stock list holds them", async () => {
    const j = await (await fetch(s.url + "/api/config")).json()
    expect(j.volumes.some((v: any) => v.builtin || v.path === builtinPresets)).toBe(false)
    const st = await (await fetch(s.url + "/api/stock?engine=ALCO")).json()
    expect(st.names).toEqual(Object.keys(presets).sort((a, b) => a.localeCompare(b)))
  })
  test("the release server lists them in the stock list too, and still no folder", async () => {
    const r = await startServer({ port: 0, dir: "", release: true })
    try {
      const j = await (await fetch(r.url + "/api/config")).json()
      expect(j.volumes.some((v: any) => v.builtin || v.path === builtinPresets)).toBe(false)
      expect((await (await fetch(r.url + "/api/stock?engine=ALCO")).json()).names.length).toBe(34)
    } finally { r.stop() }
  }, 300_000)
})
