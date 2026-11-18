// Shared helpers of the ALCO preset tools (scripts/make-presets.ts, test/alco-presets.test.ts): a preset is a set of parameter values over the engine
// defaults, by parameter name, written only through the editor's own wasm host (server/wasm-host.ts, the ALCO runtime module of build/modules), never
// through a copy of the DSP.
import { WasmHost } from "../server/wasm-host"

export type Json = Record<string, any>
/** "Name" when the parameter name is unique, else "Section/Name" (the three envelopes share Attack Decay Sustain Release). */
export type Preset = Record<string, number>

export function paramIndex(meta: Json, key: string): number {
  const [a, b] = key.includes("/") ? key.split("/") : [null, key]
  const hits = meta.params.map((p: Json, i: number) => (p.name === b && (a === null || p.section === a) ? i : -1)).filter((i: number) => i >= 0)
  if (hits.length !== 1) throw new Error(`${meta.engine ?? "ALCO"}: parameter '${key}' matches ${hits.length} parameters`)
  return hits[0]
}

/** The full patch JSON of a preset: engine defaults with the preset's values on top, every value checked against the parameter's range. */
export function buildPatch(meta: Json, name: string, preset: Preset): Json {
  const values: number[] = meta.init.values.slice()
  for (const [k, v] of Object.entries(preset)) {
    const i = paramIndex(meta, k)
    const p = meta.params[i]
    if (typeof v !== "number" || v < p.min || v > p.max) throw new Error(`${meta.engine ?? "ALCO"} '${name}': ${k} = ${v} is outside ${p.min} .. ${p.max}`)
    values[i] = v
  }
  return { ...meta.init, values }
}

export async function openHost(engine = "ALCO"): Promise<WasmHost> {
  const w = await WasmHost.open()
  if (!w || !w.engines.includes(engine)) throw new Error(`the wasm host has no ${engine} module (bun scripts/modules.ts installs build/modules)`)
  return w
}
