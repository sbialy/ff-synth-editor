// A roll picks ALCO's A File and B File (public/wavepick.js) for the oscillators whose type is Wave after the roll, from the same seed, and never touches what
// the frozen algorithm gives the other parameters. Needs the ALCO module (the runtime wasm host), skipped without it.
import { describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { join } from "node:path"
// @ts-ignore plain browser modules
import { applyRoll, rollSettings, buildRecipe, decodeCode, encodeRecipe, replaySteps } from "../public/recipe.js"
// @ts-ignore
import { formatSeed } from "../public/seed.js"
// @ts-ignore
import { waveSlots } from "../public/wavepick.js"
import { outDir } from "../scripts/build-wasm"
import { WasmHost } from "../server/wasm-host"
import { ALCO_ONLY } from "./helpers"

const A_WAVE = 0, B_WAVE = 6, A_FILE = 71, B_FILE = 72
const SEEDS = { none: "2-0000-0000-0000-1X", a: "2-0000-0000-0000-8F", b: "2-0000-0000-0000-E3", both: "2-0000-0000-0007-7D" }
const names = Array.from({ length: 143 }, (_, i) => `AKWF_${String(i).padStart(4, "0")}.wav`)

describe.skipIf(ALCO_ONLY.length === 0 || !existsSync(join(outDir("runtime"), "poly.mjs")))("a roll and the wave files (ALCO)", () => {
  let meta: any
  const open = async () => { meta ??= (await WasmHost.open())!.request({ cmd: "meta", engine: "ALCO" }); return meta }
  const roll = (patch: any, seed: string, o: any = {}, waves: string[] | null = names) =>
    applyRoll(meta, patch, rollSettings(meta, { seed, algo: 2, amount: 100, sections: null, locks: [], macros: false, ...o }), waves)
  const isWave = (p: any, type: number, wave: number) => p.values[type] === wave

  test("the file parameters are found with their oscillator type", async () => {
    await open()
    expect(waveSlots(meta)).toMatchObject([{ file: A_FILE, type: A_WAVE, wave: 10 }, { file: B_FILE, type: B_WAVE, wave: 9 }])
  })

  test("a roll sets a file only on an oscillator whose type is Wave after the roll", async () => {
    await open()
    const start = structuredClone(meta.init)
    start.values[A_FILE] = 7; start.values[B_FILE] = 9
    for (const [key, a, b] of [["none", false, false], ["a", true, false], ["b", false, true], ["both", true, true]] as const) {
      const { patch, plan } = roll(start, SEEDS[key])
      expect(isWave(patch, A_WAVE, 10)).toBe(a)
      expect(isWave(patch, B_WAVE, 9)).toBe(b)
      if (a) { expect(patch.values[A_FILE]).toBeGreaterThanOrEqual(1); expect(patch.values[A_FILE]).toBeLessThanOrEqual(143); expect(plan.values[A_FILE]).toBe(patch.values[A_FILE]) }
      else { expect(patch.values[A_FILE]).toBe(7); expect(plan.values[A_FILE]).toBeUndefined() }
      if (b) { expect(patch.values[B_FILE]).toBeGreaterThanOrEqual(1); expect(patch.values[B_FILE]).toBeLessThanOrEqual(143) } else expect(patch.values[B_FILE]).toBe(9)
      // the file is stored with its path, the way a pick in the list is
      if (a) expect(patch.waves.find((w: any) => w.param === A_FILE)).toEqual({ param: A_FILE, path: names[patch.values[A_FILE] - 1], index: patch.values[A_FILE] })
    }
  })

  test("the same seed gives the same files twice, from any start, and every other parameter is what the frozen algorithm gave before", async () => {
    await open()
    const one = roll(meta.init, SEEDS.both).patch
    const other = structuredClone(meta.init)
    other.values[A_FILE] = 50; other.values[B_FILE] = 60; other.values[A_WAVE] = 3
    const two = roll(other, SEEDS.both).patch
    expect([one.values[A_FILE], one.values[B_FILE]]).toEqual([97, 120])
    expect([two.values[A_FILE], two.values[B_FILE]]).toEqual([97, 120])
    expect(roll(meta.init, SEEDS.both).patch).toEqual(one)
    // everything but the files equals a roll that locks the files and the wave pick never ran (no wave set)
    const noSet = roll(meta.init, SEEDS.both, {}, null).patch
    expect(noSet.values[A_FILE]).toBe(0)
    expect(noSet.values.map((v: number, i: number) => (i === A_FILE || i === B_FILE ? 0 : v))).toEqual(one.values.map((v: number, i: number) => (i === A_FILE || i === B_FILE ? 0 : v)))
  })

  test("a locked file stays, a locked or switched off section leaves it, Amount 0 changes nothing, a partial Amount changes it in some seeds only", async () => {
    await open()
    const start = structuredClone(meta.init); start.values[A_FILE] = 7
    expect(roll(start, SEEDS.a, { locks: [A_FILE] }).patch.values[A_FILE]).toBe(7)
    expect(roll(start, SEEDS.a, { sections: ["Oscillator B"] }).patch.values[A_FILE]).toBe(7)
    expect(roll(start, SEEDS.a, { amount: 0 }).patch.values[A_FILE]).toBe(7)
    start.values[A_WAVE] = 10 // already a Wave oscillator, so a half way roll often ends on Wave too
    const same = [] as boolean[]
    for (let s = 1n; s <= 60n; s++) {
      const half = roll(start, formatSeed(s, 2), { amount: 50 }).patch
      if (half.values[A_WAVE] !== 10) expect(half.values[A_FILE]).toBe(7)
      else same.push(half.values[A_FILE] === 7)
    }
    expect(same.some((x) => x)).toBe(true) // some seeds leave the file at 50%
    expect(same.some((x) => !x)).toBe(true) // and some change it
  })

  test("old roll codes that locked the files (every roll before the files were rolled) still leave them alone", async () => {
    await open()
    const start = structuredClone(meta.init); start.values[A_FILE] = 7; start.values[B_FILE] = 9
    const { patch } = roll(start, SEEDS.both, { locks: [A_FILE, B_FILE] })
    expect(isWave(patch, A_WAVE, 10) && isWave(patch, B_WAVE, 9)).toBe(true)
    expect([patch.values[A_FILE], patch.values[B_FILE]]).toEqual([7, 9])
  })

  test("a recipe replays the files, a replay without the set leaves them", async () => {
    await open()
    const settings = rollSettings(meta, { seed: SEEDS.both, algo: 2, amount: 100, sections: null, locks: [], macros: false })
    const rolled = roll(meta.init, SEEDS.both).patch
    const entries = [{ kind: "base", snap: { values: [...meta.init.values], macros: [] } }, { kind: "roll", settings, snap: { values: [...rolled.values], macros: [] } }]
    const text = encodeRecipe(buildRecipe(meta, "ALCO", { kind: "init" }, entries))
    const code = decodeCode(text)
    expect(replaySteps(meta, meta.init, code.steps, names).patch).toEqual(rolled)
    expect(replaySteps(meta, meta.init, code.steps, names).patch.values[A_FILE]).toBe(97)
    expect(replaySteps(meta, meta.init, code.steps, null).patch.values[A_FILE]).toBe(0)
  })
})
