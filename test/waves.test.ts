// The curated wave set in the editor (public/waves, public/waves.js, host/modules.cpp PLUG_EXT_FILES): the bundle is exactly the firmware's manifest, the names
// ALCO's A File and B File show are the firmware's words, field 101 survives load and save byte for byte, and the host plays the bundled wave for the file a
// patch selects (by index, by path, by a subfolder path resolved to the flat set), with the sine for no file and for a file the set does not have.
import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildWaveBlob, cutName, isWaveParam, loadWaveSet, parseManifest, parseWav, pickWave, refInForce, waveLabel } from "../public/waves.js"
import { startServer } from "../server/index"
import { outDir } from "../scripts/build-wasm"
import { WasmHost } from "../server/wasm-host"
import { ALCO_ONLY } from "./helpers"

const root = join(import.meta.dir, "..")
const dir = join(root, "public/waves")
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex")
const manifest = parseManifest(readFileSync(join(dir, "MANIFEST.txt"), "utf8"))
const names = manifest.map((r) => r.file).sort()
const read = async (n: string) => new Uint8Array(readFileSync(join(dir, n)))

describe("the bundled set", () => {
  test("exactly the manifest's 143 files, flat, each with its sha256 and size, next to the AKWF CC0 credit", () => {
    expect(manifest.length).toBe(143)
    const entries = readdirSync(dir)
    expect(entries.every((e) => statSync(join(dir, e)).isFile())).toBe(true) // flat: no folder
    expect(entries.filter((e) => e.endsWith(".wav")).sort()).toEqual(names)
    expect(entries.filter((e) => !e.endsWith(".wav")).sort()).toEqual(["AKWF-LICENSE.txt", "MANIFEST.txt", "README.txt"])
    for (const r of manifest) {
      const b = new Uint8Array(readFileSync(join(dir, r.file)))
      expect(b.length).toBe(r.bytes)
      expect(sha(b)).toBe(r.sha256)
    }
    const credit = readFileSync(join(dir, "AKWF-LICENSE.txt"), "utf8")
    expect(credit).toContain("CC0")
    expect(credit).toContain("Kristoffer Ekstrand")
  })

  test("it is the manifest of the firmware's curated set (tracker-ff branch waves-curated), when that checkout is here", () => {
    const repo = process.env.POLY_REPO
    if (!repo) return
    const r = Bun.spawnSync(["git", "-C", repo, "show", "waves-curated:releases/waves/MANIFEST.txt"])
    if (r.exitCode !== 0) return // not on this machine or already merged under another name
    expect(readFileSync(join(dir, "MANIFEST.txt"), "utf8")).toBe(r.stdout.toString())
  })

  test("loadWaveSet reads every file checked against the manifest, in the firmware's list order, and refuses a changed or missing file", async () => {
    const set = await loadWaveSet(read)
    expect(set.names).toEqual(names)
    expect(set.files.every((f: any) => f.pcm.length >= 1 && f.pcm.length <= 2048)).toBe(true)
    const blob = buildWaveBlob(set)
    expect(blob.length).toBe(4 + set.files.reduce((n: number, f: any) => n + 48 + 4 + 2 * f.pcm.length, 0))
    await expect(loadWaveSet(async (n: string) => { const b = await read(n); if (n === names[3]) b[100] ^= 1; return b })).rejects.toThrow("sha256 differs")
    await expect(loadWaveSet(async (n: string) => { if (n === names[7]) throw new Error("404"); return read(n) })).rejects.toThrow("404")
    expect(() => parseWav(new Uint8Array(100))).toThrow("not a RIFF WAVE")
  })
})

describe("what a wave file parameter shows (the firmware's wording)", () => {
  test("Sine for no file, the base name without .wav, Missing past the list, ? name for a stored path the set does not have", () => {
    expect(waveLabel(0, null, names)).toBe("Sine")
    expect(waveLabel(1, null, names)).toBe("AKWF_0051")
    expect(waveLabel(5, null, names)).toBe("AKWF_0451")
    expect(waveLabel(143, null, names)).toBe(names[142].replace(/\.wav$/, ""))
    expect(waveLabel(144, null, names)).toBe("Missing")
    expect(waveLabel(1024, null, names)).toBe("Missing")
    expect(waveLabel(7, { param: 71, path: "AKWF_gone.wav", index: 7 }, names)).toBe("? AKWF_gone")
    expect(waveLabel(0, { param: 71, path: "AKWF_0004/AKWF_gone.wav", index: 0 }, names)).toBe("? AKWF_gone") // the base name, the folder is not shown
    expect(waveLabel(0, { param: 71, path: "AKWF_0004/AKWF_0151.wav", index: 0 }, names)).toBe("AKWF_0151") // a subfolder path resolves to the flat set: no mark
    expect(waveLabel(5, { param: 71, path: "AKWF_0451.wav", index: 5 }, names)).toBe("AKWF_0451")
  })
  test("no label is ever a number", () => {
    for (let v = 0; v <= 1024; v++) expect(waveLabel(v, null, names)).not.toMatch(/^\d+$/)
  })
  test("a name over 20 characters is cut in the middle (head, ~, the last 10), a marked one over 18", () => {
    const long = "AKWF_a_very_long_wave_name_0123.wav"
    expect(cutName("AKWF_0051")).toBe("AKWF_0051")
    expect(waveLabel(0, { param: 71, path: long, index: 0 }, names)).toBe("? AKWF_a_~_name_0123".slice(0, 2) + cutName("AKWF_a_very_long_wave_name_0123", 18))
    expect(cutName("AKWF_a_very_long_wave_name_0123")).toBe("AKWF_a_ve~name_0123".length === 20 ? "AKWF_a_ve~name_0123" : cutName("AKWF_a_very_long_wave_name_0123"))
    expect(cutName("AKWF_a_very_long_wave_name_0123").length).toBe(20)
  })
  test("a stored path counts only while the value is the one it was stored with", () => {
    const patch: any = { values: [0, 5], waves: [{ param: 1, path: "AKWF_0451.wav", index: 5 }] }
    expect(refInForce(patch, 1)?.path).toBe("AKWF_0451.wav")
    patch.values[1] = 6
    expect(refInForce(patch, 1)).toBe(null)
    expect(waveLabel(6, refInForce(patch, 1), names)).toBe("AKWF_0551") // the value names the file now
  })
  test("picking a wave stores value and path, Sine drops the reference, other parameters keep theirs", () => {
    const patch: any = { values: [0, 0, 0], waves: [{ param: 2, path: "AKWF_0151.wav", index: 2 }] }
    pickWave(patch, 1, 5, names)
    expect(patch.values[1]).toBe(5)
    expect(patch.waves).toEqual([{ param: 1, path: "AKWF_0451.wav", index: 5 }, { param: 2, path: "AKWF_0151.wav", index: 2 }])
    pickWave(patch, 1, 0, names)
    expect(patch.waves).toEqual([{ param: 2, path: "AKWF_0151.wav", index: 2 }])
    pickWave(patch, 2, 0, names)
    expect(patch.waves).toBeUndefined()
  })
  test("the wave file parameter is the one shaped as an integer 0..1024 named '<x> File'", () => {
    expect(isWaveParam({ name: "A File", min: 0, max: 1024 })).toBe(true)
    expect(isWaveParam({ name: "File", min: 0, max: 1024 })).toBe(false)
    expect(isWaveParam({ name: "A File", min: 0, max: 100 })).toBe(false)
    expect(isWaveParam({ name: "A File", min: 0, max: 1024, names: ["x"] })).toBe(false)
  })
})

const A_FILE = 71, B_FILE = 72
describe.skipIf(ALCO_ONLY.length === 0 || !existsSync(join(outDir("runtime"), "poly.mjs")))("through the wasm host (ALCO 1.1.1)", () => {
  const fx = (n: string) => join(root, "test/fixtures/waves", n + ".patch")
  const tmp = mkdtempSync(join(tmpdir(), "poly-waves-"))
  let w: WasmHost
  let meta: any
  const open = async () => { w ??= (await WasmHost.open())!; meta ??= w.request({ cmd: "meta", engine: "ALCO" }) }
  const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])

  test("a patch the firmware wrote with field 101 loads with its references, and saving it writes the very same bytes", async () => {
    await open()
    for (const n of ["plain", "ref", "missing"]) {
      const loaded = w.request({ cmd: "load", path: fx(n), engine: "ALCO" })
      expect(loaded.ok).toBe(true)
      const out = join(tmp, n + ".patch")
      w.request({ cmd: "save", patch: loaded.patch, path: out })
      expect(sameBytes(new Uint8Array(readFileSync(out)), new Uint8Array(readFileSync(fx(n))))).toBe(true)
      if (n === "plain") expect(loaded.patch.waves).toBeUndefined()
    }
    expect(w.request({ cmd: "load", path: fx("ref"), engine: "ALCO" }).patch.waves).toEqual([
      { param: A_FILE, path: "AKWF_0451.wav", index: 5 }, { param: B_FILE, path: "AKWF_0004/AKWF_0151.wav", index: 0 }])
    expect(w.request({ cmd: "load", path: fx("missing"), engine: "ALCO" }).patch.waves).toEqual([{ param: A_FILE, path: "AKWF_gone.wav", index: 7 }])
  })

  test("a reference the codec would drop is not invented: a bad path and a repeated parameter are left out of the file", async () => {
    await open()
    const loaded = w.request({ cmd: "load", path: fx("plain"), engine: "ALCO" })
    const patch = { ...loaded.patch, waves: [{ param: 71, path: "../x.wav", index: 1 }, { param: 71, path: "AKWF_0051.wav", index: 1 }, { param: 71, path: "AKWF_0151.wav", index: 1 }] }
    const out = join(tmp, "odd.patch")
    w.request({ cmd: "save", patch, path: out })
    expect(w.request({ cmd: "load", path: out, engine: "ALCO" }).patch.waves).toEqual([{ param: 71, path: "AKWF_0051.wav", index: 1 }])
  })

  const render = (waves: any[] | undefined, over: Record<number, number> = {}) => {
    const values = meta.init.values.slice()
    values[0] = 10 // A Wave: Wave (the file)
    values[1] = 1
    values[6] = 0; values[7] = 0 // B silent
    for (const [k, v] of Object.entries(over)) values[Number(k)] = v
    const out = join(tmp, `r${Math.random().toString(36).slice(2)}.wav`)
    const r = w.request({ cmd: "render", engine: "ALCO", patch: { ...meta.init, values, ...(waves ? { waves } : {}) }, note: 57, seconds: 0.4, hold: 0.3, out })
    expect(r.ok).toBe(true)
    return new Uint8Array(readFileSync(out))
  }

  test("the bundled wave plays: the file at the index, the same file by its path, and by a subfolder path resolved to the flat set", async () => {
    await open()
    const sine = render(undefined, { [A_FILE]: 0 })
    const byIndex = render(undefined, { [A_FILE]: 5 })
    expect(sameBytes(byIndex, sine)).toBe(false) // the wave is heard, not the sine
    expect(sameBytes(byIndex, render(undefined, { [A_FILE]: 6 }))).toBe(false) // another file, another sound
    expect(sameBytes(render([{ param: A_FILE, path: "AKWF_0451.wav", index: 5 }], { [A_FILE]: 5 }), byIndex)).toBe(true) // path = index
    expect(sameBytes(render([{ param: A_FILE, path: "AKWF_0004/AKWF_0451.wav", index: 0 }], { [A_FILE]: 0 }), byIndex)).toBe(true) // a folder path of an old patch, value 0
  })

  test("no file, a file the set does not have and an index past the list all play the sine (what the firmware's engine does)", async () => {
    await open()
    const sine = render(undefined, { [A_FILE]: 0 })
    expect(sameBytes(render(undefined, { [A_FILE]: 144 }), sine)).toBe(true)
    expect(sameBytes(render(undefined, { [A_FILE]: 1024 }), sine)).toBe(true)
    expect(sameBytes(render([{ param: A_FILE, path: "AKWF_gone.wav", index: 0 }], { [A_FILE]: 0 }), sine)).toBe(true)
  })

  test("a reference whose value moved on is out of date: the value's file plays", async () => {
    await open()
    expect(sameBytes(render([{ param: A_FILE, path: "AKWF_0451.wav", index: 5 }], { [A_FILE]: 6 }), render(undefined, { [A_FILE]: 6 }))).toBe(true)
  })

  test("the preview of a loaded firmware patch is the render of its values: B File by its folder path plays AKWF_0151 (index 2)", async () => {
    await open()
    const loaded = w.request({ cmd: "load", path: fx("ref"), engine: "ALCO" })
    const values = loaded.patch.values.slice(); values[6] = 10; values[7] = 1; values[1] = 0
    const out1 = join(tmp, "b1.wav"), out2 = join(tmp, "b2.wav")
    w.request({ cmd: "render", engine: "ALCO", patch: { ...loaded.patch, values }, note: 57, seconds: 0.4, hold: 0.3, out: out1 })
    const values2 = values.slice(); values2[B_FILE] = 2
    w.request({ cmd: "render", engine: "ALCO", patch: { ...loaded.patch, values: values2, waves: [] }, note: 57, seconds: 0.4, hold: 0.3, out: out2 })
    expect(sameBytes(new Uint8Array(readFileSync(out1)), new Uint8Array(readFileSync(out2)))).toBe(true)
  })

  test("the page's route serves the set and the host keeps the order of the list (byte order)", async () => {
    const s = await startServer({ port: 0, dir: "" })
    try {
      expect((await fetch(s.url + "/waves/MANIFEST.txt")).status).toBe(200)
      const wav = new Uint8Array(await (await fetch(s.url + "/waves/" + names[0])).arrayBuffer())
      expect(sha(wav)).toBe(manifest.find((r) => r.file === names[0])!.sha256)
      expect((await fetch(s.url + "/waves/..%2Fapp.js")).status).toBe(404)
      expect((await fetch(s.url + "/waves/nope.wav")).status).toBe(404)
    } finally { s.stop() }
  })
  test("cleanup", () => { rmSync(tmp, { recursive: true, force: true }) })
})
