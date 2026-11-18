// Render smoke of every engine the editor serves: Init plus one factory patch (POLY_FACTORY_DIR/<ENGINE>, the first by name) or, without one, a fixed
// variant (every continuous parameter 25% of the way to its max). Exit 1 when a render is silent. Usage: bun scripts/smoke-engines.ts
import { readdirSync } from "node:fs"
import { join } from "node:path"
import { HostClient } from "../server/host"
const fac = process.env.POLY_FACTORY_DIR ?? ""
const h = new HostClient(); await h.ready
const e = (await h.request({ cmd: "engines" })).engines
const rows: string[] = []
let bad = 0
for (const x of e) {
  const m = await h.request({ cmd: "meta", engine: x.name })
  const note = x.name === "PERC" || x.name === "TTYPE" ? 36 : 60
  const r1 = await h.request({ cmd: "render", engine: x.name, patch: m.init, note, velocity: 100, seconds: 0.6, hold: 0.4, out: `/tmp/poly-smoke-${x.name}-init.wav` })
  let label = "", r2: any
  let files: string[] = []
  try { files = readdirSync(join(fac, x.name)).filter((f) => f.endsWith(".patch")).sort() } catch {}
  if (files.length) {
    const f = files[0]!
    const p = (await h.request({ cmd: "load", path: join(fac, x.name, f), engine: x.name })).patch
    label = `factory ${f}`
    r2 = await h.request({ cmd: "render", engine: x.name, patch: p, note, velocity: 100, seconds: 0.6, hold: 0.4, out: `/tmp/poly-smoke-${x.name}-b.wav` })
  } else {
    const values = m.init.values.map((v: number | null, i: number) => { const q = m.params[i]; return v === null || !q || q.stepped || i === m.volumeParam ? v : v + (q.max - v) * 0.25 })
    label = "variant (non-stepped params 25% toward max)"
    r2 = await h.request({ cmd: "render", engine: x.name, patch: { ...m.init, values }, note, velocity: 100, seconds: 0.6, hold: 0.4, out: `/tmp/poly-smoke-${x.name}-b.wav` })
  }
  if (!r1.nonSilent || !r2.nonSilent) bad++
  rows.push(`${x.name.padEnd(9)} init ${r1.nonSilent ? "sound" : "SILENT"}  ${label}: ${r2.nonSilent ? "sound" : "SILENT"}`)
}
h.close()
console.log(rows.join("\n"))
console.log(`${e.length} engines, ${bad} with a silent render`)
if (bad) process.exit(1)
