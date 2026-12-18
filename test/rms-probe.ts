// The played rms of the live page tests, measured inside the page. The worklet posts a stats message (rms and peak of its output, one per ~85 ms) that the
// page stores as `window.__inserts.heard`. Polling that over the DevTools connection from the test makes the window depend on how late each round trip comes
// back, which on a busy machine moves the window inside the note. Here the page keeps every stats message with its own clock (`performance.now()`), the key
// goes down inside the page at a recorded time and the window is cut from that time, so it sits at the same place in every note whatever the load.

/** Install the recorder (once per document): `heard` becomes an accessor that also appends { t, rms, peak } to `window.__rms`. */
export const INSTALL_RMS = `(() => {
  const ins = window.__inserts
  if (window.__rms) return true
  window.__rms = []
  let cur = ins.heard
  Object.defineProperty(ins, "heard", { configurable: true, enumerable: true, get: () => cur, set: (v) => { cur = v; if (v) window.__rms.push({ t: performance.now(), rms: v.rms, peak: v.peak }) } })
  return true
})()`

/**
 * Press or release the key at a recorded time `t0`, wait inside the page until the stats of the window are in and answer a number measured over the stats that
 * arrived in [t0 + from, t0 + to] (page clock). `how` is "mean" (the mean rms of the stats, for a steady tail) or "energy" (sqrt of the sum of the squared rms, the
 * level of the whole note). The note of these tests is a short pluck (its rms falls from 0.03 to 0.001 in half a second): the mean of a window that starts 120 ms
 * after the key down depends on whether the first, loudest stats of the note fall inside it, and that follows the load (the time from the key down to the first
 * sound moves from 100 to 200 ms) and where the 85 ms stats blocks fall on the onset. The summed energy does not: each block holds its share of it, wherever the
 * blocks fall, as long as the window is wide enough for the whole note.
 * Answers { n: stats in the window, value, series }.
 */
export const keyAndMeasure = (kind: "keydown" | "keyup", how: "mean" | "energy", from: number, to: number) => `(async () => {
  const t0 = performance.now()
  window.dispatchEvent(new KeyboardEvent(${JSON.stringify(kind)}, { key: "a" }))
  await new Promise((r) => setTimeout(r, ${to} + 100))
  const w = window.__rms.filter((s) => s.t >= t0 + ${from} && s.t <= t0 + ${to})
  const value = ${JSON.stringify(how)} === "mean" ? w.reduce((a, s) => a + s.rms, 0) / Math.max(1, w.length) : Math.sqrt(w.reduce((a, s) => a + s.rms * s.rms, 0))
  return { n: w.length, value, series: w.map((s) => +s.rms.toFixed(4)) }
})()`

/** The key goes up inside the page and nothing is measured (the end of a note that was measured by keyAndMeasure("keydown", ...)). */
export const KEY_UP = `window.dispatchEvent(new KeyboardEvent("keyup", { key: "a" })), true`
