// Macro depth Add / Scale (tracker-ff 1.4.0, PatchData field 100 macroMode, open_patchio.cpp): the patch JSON carries "macroMode" (0 Add, 1 Scale) through the
// firmware's own codec and back.
//   - a new patch (meta init) is Scale, as the firmware makes it
//   - Scale saves the field and loads back as Scale, Add saves no field (absent = Add) and loads back as Add, the bytes of the two differ
//   - the save, encode and codec paths agree on the bytes for both modes
//   - an unknown mode in the JSON is written as Add, as the codec reads it
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { newHost } from "./helpers"
import type { HostClient } from "../server/host"

let host: HostClient
let tmp: string
beforeAll(async () => { host = await newHost(); tmp = mkdtempSync(join(tmpdir(), "poly-editor-macromode-")) }, 300_000)
afterAll(() => { host.close(); rmSync(tmp, { recursive: true, force: true }) })

describe("macroMode round trip", () => {
  for (const engine of ["ACD", "JU6", "ALCO"]) {
    test(`${engine}: Add and Scale survive save and load, Scale is the default of a new patch`, async () => {
      const m = await host.request({ cmd: "meta", engine })
      expect(m.init.macroMode).toBe(1)
      const bytes: Record<number, string> = {}
      for (const mode of [0, 1]) {
        const patch = { ...structuredClone(m.init), macroMode: mode }
        patch.macros[0].targets = [{ param: 0, amount: 0.5 }]
        const path = join(tmp, engine, `mode${mode}.patch`)
        expect((await host.request({ cmd: "save", path, patch })).ok).toBe(true)
        bytes[mode] = readFileSync(path).toString("hex")
        const codec = await host.request({ cmd: "codec", engine, patch })
        expect(codec.hex).toBe(bytes[mode])
        expect((await host.request({ cmd: "encode", engine, patch })).hex).toBe(bytes[mode])
        const back = (await host.request({ cmd: "load", path, engine })).patch
        expect(back.macroMode).toBe(mode)
      }
      expect(bytes[0]).not.toBe(bytes[1])
      // field 100 (varint tag 100 << 3 | 0 = 0xa0 0x06) followed by the Scale byte is only in the Scale file
      expect(bytes[1]).toContain("a00601")
      expect(bytes[0]).not.toContain("a00601")
    })
  }

  test("an unknown mode in the JSON is written as Add", async () => {
    const m = await host.request({ cmd: "meta", engine: "ACD" })
    const add = await host.request({ cmd: "codec", engine: "ACD", patch: { ...structuredClone(m.init), macroMode: 0 } })
    const odd = await host.request({ cmd: "codec", engine: "ACD", patch: { ...structuredClone(m.init), macroMode: 7 } })
    expect(odd.hex).toBe(add.hex)
  })
})
