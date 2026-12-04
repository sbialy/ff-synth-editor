// The wave file part of a roll: ALCO's A File and B File ("<x> File" with the oscillator type "<x> Wave").
//
// The frozen algorithm (algo2.js) never sees these parameters: applyRoll (recipe.js) hands it the file parameters as locked, so what a seed
// gives for every other parameter is exactly what it always gave. The file is picked here, from the same seed, in a stream of its own
// (kind 3, key = the parameter's slot, prng.js is only read), so the same seed, Amount and wave set give the same files again.
//   A file parameter is rolled when it is not locked, its section is on, Amount is over 0 and the oscillator type is Wave AFTER the roll.
//   target = 1 + floor(u32 * count / 2^32), u32 = the top 32 bits of draw 0, count = the number of waves in the set
//   Amount A (whole percent): the file changes when r * 100 < A * 65536, r = the top 16 bits of draw 1, so A = 100 always, A = 50 in half of the seeds
// No DOM and no host: the page, recipes and the tests use it.
import { drawAt, hi16, hi32, stream } from "./prng.js"
import { isWaveParam } from "./waves.js"

export const KIND_WAVE = 3

const slotOf = (p, i) => p.id ?? i

/** The file parameters of an engine with their oscillator type: [{ file: slot, type: slot, wave: the type value that means "Wave" }] (none for most engines). */
export function waveSlots(meta) {
  const out = []
  meta.params.forEach((p, i) => {
    if (!isWaveParam(p)) return
    const type = meta.params.findIndex((q) => q.name === p.name.slice(0, -5) + " Wave" && Array.isArray(q.names) && q.names.includes("Wave"))
    if (type < 0) return
    const q = meta.params[type]
    out.push({ file: slotOf(p, i), type: slotOf(q, type), wave: q.min + q.names.indexOf("Wave"), typeDef: q.def })
  })
  return out
}

/** The slots a roll must hand the frozen algorithm as locked: every file parameter (the pick below is the only thing that moves them). */
export const waveFileSlots = (meta) => meta.params.flatMap((p, i) => (isWaveParam(p) ? [slotOf(p, i)] : []))

/**
 * The files a roll picks.
 * @param after  the patch after the frozen part of the roll (the oscillator types as they are now)
 * @param o      { seed (BigInt), engineId, percent (whole), sections (array or null), locks (array or Set of the user's locks), names (the sorted wave names of the set) }
 * @returns [{ param, k }]: k is 1..names.length, the index of the wave in the set (the value of the parameter)
 */
export function pickWaves(meta, after, o) {
  const count = o.names?.length ?? 0
  if (!count || !(o.percent > 0)) return []
  const locks = new Set(o.locks ?? [])
  const enabled = o.sections ? new Set(o.sections) : null
  const inSection = (id) => {
    if (!enabled) return true
    const names = meta.sections.filter((s) => s.params.includes(id)).map((s) => s.name)
    return (names.length ? names : ["Other"]).some((n) => enabled.has(n))
  }
  const picks = []
  for (const w of waveSlots(meta)) {
    if (locks.has(w.file) || !inSection(w.file)) continue
    const type = Number.isFinite(after.values[w.type]) ? after.values[w.type] : w.typeDef
    if (Math.round(type) !== w.wave) continue
    const st = stream(o.seed, meta.engineId ?? 0, KIND_WAVE, w.file)
    const r = hi16(drawAt(st, 1))
    if (r * 100 >= o.percent * 65536) continue
    picks.push({ param: w.file, k: 1 + Number((BigInt(hi32(drawAt(st, 0))) * BigInt(count)) >> 32n) })
  }
  return picks
}
