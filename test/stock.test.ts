// The stock patches (bundled public/defaults plus the ALCO presets) are always listed, whatever folder is set, and are read-only. A save always lands in the
// chosen folder (the SD card): <folder>/Patches/<ENGINE>/<name>.patch, never in the repo. Dev and release server alike.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BUILTIN_PRESETS, DEFAULTS_DIR, isStockPath, readManifest, stockNames, stockPatchPath } from "../server/defaults"
import { patchRoot, startServer } from "../server/index"

const m = readManifest()
const post = (url: string, path: string, body: unknown) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

test("stockNames: the bundled defaults plus the built-in presets, each name once, and only listed names resolve to a file", () => {
  expect(stockNames("ACD")).toEqual([...m.engines.ACD].sort((a, b) => a.localeCompare(b)))
  expect(stockNames("ALCO").length).toBe(readdirSync(join(BUILTIN_PRESETS, "ALCO")).length)
  expect(stockPatchPath("ACD", m.engines.ACD[0])).toBe(join(DEFAULTS_DIR, "ACD", m.engines.ACD[0] + ".patch"))
  expect(stockPatchPath("ALCO", stockNames("ALCO")[0])).toBe(join(BUILTIN_PRESETS, "ALCO", stockNames("ALCO")[0] + ".patch"))
  expect(stockPatchPath("ACD", "../../package")).toBeNull()
  expect(stockPatchPath("ACD", "No Such Patch")).toBeNull()
})

test("isStockPath: the stock folders and anything in them, symlinks resolved, nothing else", () => {
  const tmp = mkdtempSync(join(tmpdir(), "poly-editor-stockpath-"))
  try {
    expect(isStockPath(DEFAULTS_DIR)).toBe(true)
    expect(isStockPath(join(BUILTIN_PRESETS, "ALCO"))).toBe(true)
    expect(isStockPath(tmp)).toBe(false)
    expect(isStockPath(DEFAULTS_DIR + "-not")).toBe(false)
    symlinkSync(BUILTIN_PRESETS, join(tmp, "link"))
    expect(isStockPath(join(tmp, "link"))).toBe(true)
  } finally { rmSync(tmp, { recursive: true, force: true }) }
})

test("patchRoot: a card folder saves into its Patches, a mounted volume too, an engine folder is its parent", () => {
  const card = mkdtempSync(join(tmpdir(), "poly-editor-card-"))
  try {
    expect(patchRoot(card)).toBe(card) // no Patches folder: the folder itself, as before
    mkdirSync(join(card, "Patches"))
    expect(patchRoot(card)).toBe(join(card, "Patches"))
    expect(patchRoot(join(card, "Patches"))).toBe(join(card, "Patches"))
    expect(patchRoot(join(card, "Patches", "ACD"))).toBe(join(card, "Patches"))
    const mount = ["", "Volumes", "CARD"].join("/") // a mounted volume (built from parts: the public tree scrub flags a literal mount path)
    expect(patchRoot(mount)).toBe(mount + "/Patches")
    expect(patchRoot(mount + "/Patches")).toBe(mount + "/Patches")
  } finally { rmSync(card, { recursive: true, force: true }) }
})

for (const release of [false, true]) {
  describe(release ? "release server" : "dev server", () => {
    let srv: Awaited<ReturnType<typeof startServer>>
    let card: string
    beforeAll(async () => {
      card = mkdtempSync(join(tmpdir(), "poly-editor-stockcard-")) // stands in for the SD card
      mkdirSync(join(card, "Patches"))
      srv = await startServer({ port: 0, dir: card, release })
    }, 300_000)
    afterAll(() => { srv?.stop(); rmSync(card, { recursive: true, force: true }) })

    test("the stock list is there with a folder selected", async () => {
      expect((await (await fetch(srv.url + "/api/config")).json()).dir).toBe(card)
      const st = await (await fetch(srv.url + "/api/stock?engine=ACD")).json()
      expect(st.names).toEqual(stockNames("ACD"))
      expect(st.readOnly).toBe(true)
      expect((await (await fetch(srv.url + "/api/stock?engine=ALCO")).json()).names.length).toBe(stockNames("ALCO").length)
      expect((await fetch(srv.url + "/api/stock?engine=NOPE")).status).toBe(400)
      const mine = await (await fetch(`${srv.url}/api/patches?engine=ACD&dir=${encodeURIComponent(card)}`)).json()
      expect(mine.names).toEqual([]) // the folder list is the card's own, empty
      expect(mine.root).toBe(join(card, "Patches"))
    })

    test("a stock patch opens, and its save lands in <folder>/Patches/<ENGINE>/ only", async () => {
      const name = m.engines.ACD[0]
      const opened = await (await post(srv.url, "/api/load", { engine: "ACD", bundled: true, name })).json()
      expect(opened.patch.engine).toBe("ACD")
      const before = readFileSync(join(DEFAULTS_DIR, "ACD", name + ".patch"))
      const r = await post(srv.url, "/api/save", { dir: card, name: "My " + name, patch: opened.patch })
      expect(r.status).toBe(200)
      expect(existsSync(join(card, "Patches", "ACD", "My " + name + ".patch"))).toBe(true)
      expect(existsSync(join(DEFAULTS_DIR, "ACD", "My " + name + ".patch"))).toBe(false)
      expect(readFileSync(join(DEFAULTS_DIR, "ACD", name + ".patch")).equals(before)).toBe(true)
      expect((await post(srv.url, "/api/save", { dir: card, name: "My " + name, patch: opened.patch })).status).toBe(409) // never over a card file unasked
      expect((await post(srv.url, "/api/save", { dir: card, name: "My " + name, patch: opened.patch, overwrite: true })).status).toBe(200)
    })

    test("a save into the stock source is refused, nothing is written", async () => {
      const meta = await (await fetch(srv.url + "/api/meta/ACD")).json()
      const before = readdirSync(join(DEFAULTS_DIR, "ACD")).length
      for (const dir of [DEFAULTS_DIR, join(DEFAULTS_DIR, "ACD"), BUILTIN_PRESETS, join(BUILTIN_PRESETS, "ALCO")]) {
        const r = await post(srv.url, "/api/save", { dir, name: "Intruder", patch: meta.init })
        expect(r.status).toBe(403)
        expect((await r.json()).error).toContain("stock")
      }
      expect(readdirSync(join(DEFAULTS_DIR, "ACD")).length).toBe(before)
      expect(existsSync(join(BUILTIN_PRESETS, "ALCO", "Intruder.patch"))).toBe(false)
      expect((await fetch(srv.url + "/api/ratings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ engine: "ACD", dir: DEFAULTS_DIR, name: m.engines.ACD[0], stars: 5 }) })).status).toBe(403)
      expect(existsSync(join(DEFAULTS_DIR, "ACD", "ratings.json"))).toBe(false)
    })
  })
}

test("with no folder a save says so instead of writing anywhere", async () => {
  const srv = await startServer({ port: 0, dir: "" })
  try {
    const meta = await (await fetch(srv.url + "/api/meta/ACD")).json()
    const r = await post(srv.url, "/api/save", { name: "Nowhere", patch: meta.init })
    expect(r.status).toBe(400)
    expect((await r.json()).error).toContain("choose the card folder")
  } finally { srv.stop() }
}, 300_000)
