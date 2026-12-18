// OXIDE through the wasm host (the OXIDE module of tracker-engines-os, host/modules.cpp PLUG_EXT_SAMPLE): the engine is there with its Tape File row,
// no file plays the engine's own oscillator, a file of the list (by index and by its stored path) plays that file, a longer file plays its first 0.74 s, a missing path
// falls back to the oscillator, and the .patch codec keeps the Tape File's path (field 101) byte for byte. Skipped while the OXIDE module is not installed.
import { describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SAMPLE_FRAMES, buildSampleBlob, tapeFiles } from "../public/waves.js"
import { outDir } from "../scripts/build-wasm"
import { WasmHost } from "../server/wasm-host"
import { OXIDE_ONLY } from "./helpers"

let TAPE = 29 // the Tape File parameter of OXIDE (psyn/oxide/oxide_meta.h kOxideSAMPLE_PARAM), looked up by name once the engine is open
describe.skipIf(OXIDE_ONLY.length === 0 || !existsSync(join(outDir("runtime"), "poly.mjs")))("through the wasm host (OXIDE)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "poly-oxide-"))
  let w: WasmHost
  let meta: any
  const open = async () => { w ??= (await WasmHost.open())!; meta ??= w.request({ cmd: "meta", engine: "OXIDE" }); TAPE = meta.params.findIndex((p: any) => p.name === "Tape File") }
  const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])
  // every render has its own host: a host rotates its voices from one note to the next and OXIDE phases its tape wow per voice, so two renders
  // of one host differ while two renders of a fresh host are bit identical
  let blob: Uint8Array | null = null
  const render = async (values: Record<number, number> = {}, waves?: any[]) => {
    const w = (await WasmHost.open())!
    if (blob) w.setSamples(blob)
    const v = meta.init.values.slice()
    for (const [k, x] of Object.entries(values)) v[Number(k)] = x
    const out = join(tmp, `r${Math.random().toString(36).slice(2)}.wav`)
    const r = w.request({ cmd: "render", engine: "OXIDE", patch: { ...meta.init, values: v, ...(waves ? { waves } : {}) }, note: 48, seconds: 0.5, hold: 0.4, out })
    expect(r.ok).toBe(true)
    return new Uint8Array(readFileSync(out))
  }
  const list = (files: { path: string; rate: number; pcm: Int16Array }[]) => { blob = buildSampleBlob(tapeFiles({ files }, [])) }
  const tone = (n: number, f = 0.05) => Int16Array.from({ length: n }, (_, i) => Math.round(Math.sin(i * f) * 20000))

  test("the engine is listed with Tape File as an integer 0..1024 whose first word is None", async () => {
    await open()
    expect(TAPE).toBeGreaterThan(0)
    expect(meta.params[TAPE]).toMatchObject({ name: "Tape File", min: 0, max: 1024 })
  })

  test("no file plays the oscillator, a file of the list plays that file, by index and by its stored path alike", async () => {
    await open()
    list([{ path: "a_C3.wav", rate: 44100, pcm: tone(2000) }, { path: "b_C3.wav", rate: 44100, pcm: tone(2000, 0.11) }])
    const none = await render()
    const a = await render({ [TAPE]: 1 }), b = await render({ [TAPE]: 2 })
    expect(same(a, none)).toBe(false) // the file is heard, not the oscillator
    expect(same(a, b)).toBe(false)
    expect(same(await render({ [TAPE]: 1 }), a)).toBe(true) // deterministic
    expect(same(await render({ [TAPE]: 2 }, [{ param: TAPE, path: "a_C3.wav", index: 2 }]), a)).toBe(true) // the stored path wins over the value, as on the device (the list index is only the picker's)
    expect(same(await render({ [TAPE]: 1 }, [{ param: TAPE, path: "b_C3.wav", index: 1 }]), b)).toBe(true) // the path in force wins
    expect(same(await render({ [TAPE]: 1 }, [{ param: TAPE, path: "OXIDE/b_C3.wav", index: 1 }]), b)).toBe(true) // a folder path reaches the file of that name
  })

  test("a file that is not in the list and an index past the list play the oscillator, a long file plays its first 32768 frames only", async () => {
    await open()
    list([{ path: "a.wav", rate: 44100, pcm: tone(2000) }])
    const none = await render()
    expect(same(await render({ [TAPE]: 7 }), none)).toBe(true)
    expect(same(await render({ [TAPE]: 0 }, [{ param: TAPE, path: "gone.wav", index: 0 }]), none)).toBe(true)
    const head = tone(SAMPLE_FRAMES, 0.03)
    list([{ path: "long.wav", rate: 44100, pcm: head }])
    const cut = await render({ [TAPE]: 1 })
    list([{ path: "long.wav", rate: 44100, pcm: Int16Array.from([...head, ...tone(5000, 0.5)]) }]) // the page cuts: the host never sees the tail
    expect(same(await render({ [TAPE]: 1 }), cut)).toBe(true)
  })

  test("the Tape File path survives load and save: the codec keeps field 101 for the parameter, byte for byte", async () => {
    await open()
    const waves = [{ param: TAPE, path: "OXIDE/pad_C3.wav", index: 4 }]
    const a = join(tmp, "a.patch"), b = join(tmp, "b.patch")
    w.request({ cmd: "save", patch: { ...meta.init, waves }, path: a })
    const loaded = w.request({ cmd: "load", path: a, engine: "OXIDE" })
    expect(loaded.ok).toBe(true)
    expect(loaded.patch.waves).toEqual(waves)
    w.request({ cmd: "save", patch: loaded.patch, path: b })
    expect(same(new Uint8Array(readFileSync(a)), new Uint8Array(readFileSync(b)))).toBe(true)
  })
  test("a tape file is silent where no note plays: nothing before the first note, the release dies to a floor under -80 dB, the idle after it is exactly zero", async () => {
    const { WasmStream } = await import("../server/live")
    await open()
    const sample = () => Int16Array.from({ length: 600 }, (_, i) => Math.round(Math.sin((i / 600) * 2 * Math.PI) * 20000))
    const w2 = (await WasmHost.open())!
    w2.setSamples(buildSampleBlob(tapeFiles({ files: [{ path: "cycle.wav", rate: 44100, pcm: sample() }] }, [])))
    const s = new WasmStream(w2), line = (o: object) => s.line(JSON.stringify(o)), pcm = new Float32Array(128 * 344 * 8.5); let at = 0
    const pull = (blocks: number) => { for (let i = 0; i < blocks; i++) { const f = s.block(); pcm.set(new Float32Array(f.buffer, f.byteOffset + 24, 128), at); at += 128 } }
    const rms = (from: number, to: number) => Math.sqrt(pcm.subarray(Math.floor(from * 44100), Math.floor(to * 44100)).reduce((t, x) => t + x * x, 0) / Math.floor((to - from) * 44100))
    line({ cmd: "live.open", engine: "OXIDE" })
    line({ cmd: "live.param", param: TAPE, value: 1 })
    pull(172) // 0.5 s before any note
    line({ cmd: "live.note", on: true, note: 48, velocity: 100 }); pull(172) // 0.5 s held
    line({ cmd: "live.note", on: false, note: 48 }); pull(344 * 7) // 7 s: the release of the init patch is 1.4 s, the dust tail is over long before
    expect(rms(0, 0.49)).toBe(0) // 172 blocks = 0.499 s
    const held = rms(0.7, 1)
    expect(held).toBeGreaterThan(0.05) // the file is heard
    expect(rms(5, 5.5)).toBeLessThan(held * 1e-4) // -80 dB under the played level, 4 s after note off
    expect(rms(7, 7.5)).toBe(0) // idle again: no hiss, no stuck voice
  }, 60000)

  test("cleanup", () => { rmSync(tmp, { recursive: true, force: true }) })
})
