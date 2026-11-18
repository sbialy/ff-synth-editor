// Writes the built-in presets of ALCO (ours, presets/presets.json: parameter values over the engine defaults, by parameter name) as .patch files with the
// firmware's own codec, into presets/Patches/<ENGINE>/<name>.patch. The server offers that folder as "Built-in presets" (server/index.ts). Nothing of Polyend or
// OpenTracker is in it. The patches are written through the wasm host with the runtime modules, so they are what the editor itself would save.
//
// Usage: bun scripts/make-presets.ts [--check] [--only ENGINE] [--copy dir] [path/to/presets.json]
//   --check   writes nothing and fails if a file differs from what the source would write
//   --only    handles one engine (ALCO) only
//   --copy    also copies the .patch files flat to dir/ (with --only, for a card: Patches/<ENGINE>/<name>.patch is the card layout)
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { buildPatch, openHost } from "./alco-lib"

const root = join(import.meta.dir, "..")
const args = process.argv.slice(2)
const check = args.includes("--check")
const copyIdx = args.indexOf("--copy")
const copyTo = copyIdx >= 0 ? args[copyIdx + 1]! : ""
const onlyIdx = args.indexOf("--only")
const only = onlyIdx >= 0 ? args[onlyIdx + 1]! : ""
if (copyTo && !only) throw new Error("--copy needs --only ENGINE (the flat copy of one engine)")
const src = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--copy" && args[i - 1] !== "--only") ?? join(root, "presets/presets.json")
const sets: Record<string, Record<string, Record<string, number>>> = JSON.parse(readFileSync(src, "utf8"))

const host = await openHost()
let bad = 0, n = 0
for (const [engine, presets] of Object.entries(sets)) {
  if (engine.startsWith("_") || (only && engine !== only)) continue
  const meta = host.request({ cmd: "meta", engine })
  for (const [name, params] of Object.entries(presets)) {
    const patch = buildPatch(meta, `${engine} ${name}`, params)
    const dir = join(root, "presets/Patches", engine)
    const path = join(dir, name + ".patch")
    n++
    if (check) {
      const back = existsSync(path) ? host.request({ cmd: "load", path, engine }).patch : null
      const same = back && back.engine === engine && back.values.length === patch.values.length && back.values.every((v: number, i: number) => Math.fround(v) === Math.fround(patch.values[i]!))
      if (!same) { console.error(`differs: ${engine}/${name}`); bad++ }
      continue
    }
    mkdirSync(dir, { recursive: true })
    const r = host.request({ cmd: "save", path, patch })
    if (!r.ok) throw new Error(`save ${engine}/${name}: ${JSON.stringify(r)}`)
    if (copyTo) { mkdirSync(copyTo, { recursive: true }); copyFileSync(path, join(copyTo, name + ".patch")) }
    console.log(`wrote ${engine}/${name}.patch`)
  }
}
console.log(check ? `${n} presets checked, ${bad} differ` : `${n} presets written`)
process.exit(bad ? 1 : 0)
