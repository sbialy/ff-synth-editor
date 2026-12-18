// The static site (scripts/pages.ts) with no bun server: built into a temp directory under a project path (/ff-synth-editor/, as GitHub Pages serves a project
// site), served by python3 -m http.server, driven by headless Chrome. The page loads, lists the bundled default patches, plays ACD notes through the
// wasm host inside the AudioWorklet (non-silent), opens a .patch file from the disk and saves one as a download. Every request the page makes stays
// under the project path and none goes to /api. With a module set (POLY_PAGES_MODULES=dir as scripts/modules.ts --out fills it, else build/modules
// when it holds every set) PHZ plays too. Skipped when Chrome or python3 is missing.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildPages, relativeUrls } from "../scripts/pages"
import { Cdp } from "./cdp"

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const PYTHON = Bun.which("python3")
const root = join(import.meta.dir, "..")
const lockSets = Object.keys(JSON.parse(readFileSync(join(root, "modules.lock.json"), "utf8")).sets)
const modulesDir = (() => {
  if (process.env.POLY_PAGES_MODULES) return process.env.POLY_PAGES_MODULES
  const d = join(root, "build/modules") // read only
  try { const idx = JSON.parse(readFileSync(join(d, "index.json"), "utf8")); return lockSets.every((s) => s in idx.sets) ? d : undefined } catch { return undefined }
})()
const SITE = "ff-synth-editor"

test("relativeUrls makes the page's root paths relative and leaves /api alone", () => {
  expect(relativeUrls(`import { a } from "/midi.js"\nfetch("/wasm/runtime/poly.wasm"); fetch(\`/modules/\${x}\`); api("GET", "/api/engines"); const s = "a/b.js"`))
    .toBe(`import { a } from "./midi.js"\nfetch("./wasm/runtime/poly.wasm"); fetch(\`./modules/\${x}\`); api("GET", "/api/engines"); const s = "a/b.js"`)
})

describe.skipIf(!existsSync(CHROME) || !PYTHON)("static site (no server)", () => {
  let dir: string, profile: string, chrome: ReturnType<typeof Bun.spawn>, http: ReturnType<typeof Bun.spawn>, cdp: Cdp, session: string, base: string
  const served: string[] = []
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const evaluate = async (expr: string) => {
    const r = await cdp.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, session)
    if (r.exceptionDetails) throw new Error("page error: " + JSON.stringify(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text))
    return r.result.value
  }
  const until = async (expr: string, what: string, ms = 20000) => {
    const t0 = Date.now()
    for (;;) {
      if (await evaluate(expr).catch(() => false)) return
      if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}, status: ${await evaluate("document.getElementById('status').textContent").catch(() => "?")}, heard: ${await evaluate("JSON.stringify(window.__inserts?.heard)").catch(() => "?")}`)
      await sleep(50)
    }
  }
  const status = () => evaluate("document.getElementById('status').textContent") as Promise<string>
  const key = (down: boolean) => evaluate(`document.querySelector('#keys .key').dispatchEvent(new PointerEvent('${down ? "pointerdown" : "pointerup"}', { bubbles: true })), true`)
  /** the loudest rms the worklet reports within ms (its stats come every 32 quanta) */
  const loudest = async (ms: number) => {
    let best = 0
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(40)) best = Math.max(best, (await evaluate("window.__inserts.heard?.rms ?? 0")) as number)
    return best
  }
  const openFile = async (path: string) => {
    const { result } = await cdp.send("Runtime.evaluate", { expression: "document.getElementById('openfile')" }, session)
    await cdp.send("DOM.setFileInputFiles", { files: [path], objectId: result.objectId }, session)
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "poly-editor-pages-"))
    profile = mkdtempSync(join(tmpdir(), "poly-editor-chrome-"))
    await buildPages(join(dir, SITE), { modules: modulesDir })
    http = Bun.spawn([PYTHON!, "-u", "-m", "http.server", "0", "--bind", "127.0.0.1", "--directory", dir], { stdout: "pipe", stderr: "pipe" })
    // the port from the first line, every request path from the log on stderr
    const out = http.stdout.getReader(), dec = new TextDecoder()
    let first = ""
    while (!/port (\d+)/.test(first)) { const { value, done } = await out.read(); if (done) throw new Error("http.server did not start"); first += dec.decode(value) }
    base = `http://127.0.0.1:${/port (\d+)/.exec(first)![1]}/${SITE}/`
    ;(async () => { const r = http.stderr.getReader(); for (;;) { const { value, done } = await r.read(); if (done) return; for (const m of dec.decode(value).matchAll(/"(?:GET|POST|PUT|HEAD) (\S+)/g)) served.push(m[1]) } })()
    chrome = Bun.spawn([CHROME, "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
      "--autoplay-policy=no-user-gesture-required", "--mute-audio", "about:blank"], { stdout: "ignore", stderr: "ignore" })
    let port = ""
    for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0] } catch {} }
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
    cdp = await Cdp.open(version.webSocketDebuggerUrl)
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" })
    session = (await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId
    await cdp.send("Page.enable", {}, session)
    await cdp.send("Runtime.enable", {}, session)
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false }, session)
    await cdp.send("Page.navigate", { url: base }, session)
    await until(`document.querySelectorAll('#engines button').length > 0 && document.getElementById('patches').options.length > 0 && document.getElementById('patches').options[0].value !== ''`, "the engines and the default patch list")
  }, 120_000)

  afterAll(async () => {
    try { await Promise.race([cdp?.send("Browser.close"), sleep(1500)]) } catch {}
    chrome?.kill(); http?.kill()
    rmSync(dir, { recursive: true, force: true }); rmSync(profile, { recursive: true, force: true })
  })

  test("the page loads in release mode: firmware engines, no Strict box, no folder, Open and Save file", async () => {
    const engines = (await evaluate(`[...document.querySelectorAll('#engines button')].map((b) => b.dataset.engine)`)) as string[]
    expect(engines).toContain("ACD")
    expect(engines).not.toContain("NOSUCHA")
    if (modulesDir) expect(engines).toEqual(expect.arrayContaining(["PHZ", "PLK", "JU6"]))
    else expect(engines).not.toContain("PHZ")
    expect(await evaluate("document.getElementById('strict')")).toBeNull()
    // Chrome has showDirectoryPicker: the Folder box offers Choose folder, the Source box waits for a picked folder
    expect(await evaluate("document.getElementById('dir').closest('.grp').hidden")).toBe(false)
    expect(await evaluate("document.getElementById('setdir').textContent")).toBe("Choose folder")
    expect(await evaluate("document.getElementById('source').hidden")).toBe(true)
    expect(await evaluate("document.getElementById('open').textContent")).toBe("Open file")
    expect(await evaluate("document.getElementById('fwbadge').textContent")).toMatch(/^matches tracker-ff/)
    expect(await evaluate("document.querySelectorAll('#params input, #params .param, .param').length")).toBeGreaterThan(0)
  })

  test("an ACD note plays through the wasm host in the AudioWorklet", async () => {
    await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'ACD'`, "ACD selected")
    await evaluate("document.getElementById('livebtn').click(), true")
    await until("document.getElementById('livebtn').textContent === 'Live audio: on' && window.__inserts.heard", "live audio on, first worklet stats")
    expect(await loudest(400)).toBeLessThan(0.0005) // nothing held: silence
    await key(true)
    const rms = await loudest(1500)
    await key(false)
    expect(await status()).not.toMatch(/fail|error/i)
    expect(rms).toBeGreaterThan(0.002)
    console.log(`static site: ACD live note rms ${rms.toFixed(4)} from the worklet`)
  }, 30_000)

  test.skipIf(!modulesDir)("PHZ (a private runtime module) plays in the worklet too", async () => {
    await evaluate(`document.querySelector('#engines button[data-engine="PHZ"]').click(), true`)
    await until(`document.querySelector('#engines button[data-engine="PHZ"]').classList.contains('on') && document.getElementById('status').textContent !== ''`, "PHZ selected")
    await sleep(300)
    await key(true)
    const rms = await loudest(1500)
    await key(false)
    expect(rms).toBeGreaterThan(0.002)
    console.log(`static site: PHZ live note rms ${rms.toFixed(4)}`)
  }, 30_000)

  test.skipIf(!modulesDir)("ALCO's A File and B File list the bundled waves (Sine first, no number), the host plays the bundled file, and the worklet's host has the set too", async () => {
    await evaluate(`document.querySelector('#engines button[data-engine="ALCO"]').click(), true`)
    await until(`document.querySelector('#engines button[data-engine="ALCO"]').classList.contains('on') && document.getElementById('engname').textContent === 'ALCO' && document.querySelectorAll('.param').length === 74`, "ALCO selected")
    const row = (n: string) => `[...document.querySelectorAll('.param')].find((r) => r.querySelector('.pname').textContent === '${n}')`
    for (const n of ["A File", "B File"]) {
      expect(await evaluate(`${row(n)}.querySelector('select').options.length`)).toBe(144)
      expect(await evaluate(`${row(n)}.querySelector('select').selectedOptions[0].textContent`)).toBe("Sine")
      expect(await evaluate(`${row(n)}.querySelector('select').disabled`)).toBe(true) // Init's oscillators are not of type Wave
    }
    // the page's own host (static-api.js, main thread): the file at the index is heard, the sine is not the file
    const rms = async (fileValue: number) => evaluate(`(async () => {
      const api = await import("./static-api.js")
      const meta = await (await api.staticFetch("/api/meta/ALCO")).json()
      const values = meta.init.values.slice(); values[0] = 10; values[1] = 1; values[6] = 0; values[7] = 0; values[71] = ${fileValue}
      const r = await api.staticFetch("/api/render", { method: "POST", body: JSON.stringify({ engine: "ALCO", patch: { ...meta.init, values }, note: 57, seconds: 0.4, hold: 0.3 }) })
      return Number(r.headers.get("x-render-rms"))
    })()`) as Promise<number>
    const sine = await rms(0), file = await rms(5)
    expect(sine).toBeGreaterThan(0.01)
    expect(file).toBeGreaterThan(0.01)
    expect(Math.abs(file - sine)).toBeGreaterThan(0.001) // another sound: the wave is in the host
    // live, in the worklet: pick the fifth wave in the page and play a key (the set reached the worklet's host with host-init, else the engine plays the sine)
    await evaluate(`(() => { const sel = (n, v) => { const s = [...document.querySelectorAll('.param')].find((r) => r.querySelector('.pname').textContent === n).querySelector('select'); s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })) }; sel('A Wave', '10'); sel('A File', '5') })()`)
    await until(`${row("A File")}.querySelector('select').selectedOptions[0].textContent === 'AKWF_0451'`, "the fifth wave")
    if (!(await evaluate("document.getElementById('livebtn').textContent")).endsWith("on")) await evaluate("document.getElementById('livebtn').click(), true")
    await until("document.getElementById('livebtn').textContent === 'Live audio: on' && window.__inserts.heard", "live audio on")
    await sleep(500)
    await key(true)
    const live = await loudest(1500)
    await key(false)
    expect(live).toBeGreaterThan(0.002)
    expect(await status()).not.toMatch(/fail|error/i)
    // every request the page made for the set stayed under the project path
    expect(served.some((u) => u === `/${SITE}/waves/MANIFEST.txt`)).toBe(true)
    expect(served.some((u) => u.startsWith("/waves/"))).toBe(false)
    // back to a clean ACD (the picks above are unsaved edits, the next test opens a file)
    await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'ACD' && document.getElementById('status').textContent.startsWith('ACD')`, "ACD selected again")
  }, 60_000)

  test.skipIf(!modulesDir)("ALCO File is disabled unless the oscillator type is Wave, and a roll picks Files only for Wave oscillators, the same ones for the same seed", async () => {
    await evaluate(`document.querySelector('#engines button[data-engine="ALCO"]').click(), true`)
    await until(`document.querySelector('#engines button[data-engine="ALCO"]').classList.contains('on') && document.getElementById('engname').textContent === 'ALCO' && document.querySelectorAll('.param').length === 74`, "ALCO selected")
    const sel = (n: string) => `[...document.querySelectorAll('.param')].find((r) => r.querySelector('.pname').textContent === '${n}').querySelector('select')`
    const pick = (n: string, v: string) => evaluate(`(() => { const s = ${sel(n)}; s.value = '${v}'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    expect(await evaluate(`${sel("A File")}.disabled`)).toBe(true)
    await pick("A Wave", "10")
    await until(`!${sel("A File")}.disabled`, "A File enabled on a Wave oscillator")
    await pick("A File", "5")
    await until(`${sel("A File")}.selectedOptions[0].textContent === 'AKWF_0451'`, "the fifth wave")
    await pick("A Wave", "2")
    await until(`${sel("A File")}.disabled`, "A File disabled on a Saw")
    expect(await evaluate(`${sel("A File")}.selectedOptions[0].textContent`)).toBe("AKWF_0451") // the stored name stays
    const roll = async (seed: string) => {
      await evaluate(`(() => { const f = document.getElementById('randseed'); f.value = '${seed}'; f.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('randamt').value = '100'; document.getElementById('randamt').dispatchEvent(new Event('input', { bubbles: true })) })()`)
      await evaluate(`document.getElementById('status').textContent = '', document.getElementById('randgo').click(), true`)
      await until(`document.getElementById('status').textContent.includes('seed ${seed}')`, "rolled " + seed)
      await sleep(150)
      return evaluate(`(() => ({ at: ${sel("A Wave")}.value, bt: ${sel("B Wave")}.value, a: ${sel("A File")}.value, b: ${sel("B File")}.value, ad: ${sel("A File")}.disabled, bd: ${sel("B File")}.disabled }))()`) as Promise<any>
    }
    const none = await roll("2-0000-0000-0000-1X") // neither oscillator ends on Wave: the stored file stays
    expect([none.a, none.b, none.ad, none.bd]).toEqual(["5", "0", true, true])
    const both = await roll("2-0000-0000-0007-7D")
    expect([both.at, both.bt, both.a, both.b, both.ad, both.bd]).toEqual(["10", "9", "97", "120", false, false])
    await pick("A File", "3"); await pick("B File", "4")
    const again = await roll("2-0000-0000-0007-7D")
    expect([again.a, again.b]).toEqual(["97", "120"])
    await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'ACD' && document.getElementById('status').textContent.startsWith('ACD')`, "ACD selected again")
  }, 60_000)

  test("a .patch file opens from the disk (switching the engine) and saves as a download, byte for byte", async () => {
    const file = join(root, "public/defaults/FAT", readdirFirst("FAT"))
    await openFile(file)
    await until(`document.getElementById('status').textContent.startsWith('Opened')`, "the file opened")
    expect(await evaluate("document.getElementById('engname').textContent")).toBe("FAT")
    await evaluate(`document.getElementById('name').value = 'Static Test', document.getElementById('save').click(), true`)
    await until("window.__lastDownload", "the download")
    const dl = await evaluate("window.__lastDownload") as { name: string; bytes: number[] }
    expect(dl.name).toBe("Static Test.patch")
    expect(Buffer.from(dl.bytes).equals(readFileSync(file))).toBe(true)
    expect(await status()).toMatch(/^Saved Static Test\.patch/)
  }, 30_000)

  test("Save cleans a name Windows would rewrite and says the name it really saved", async () => {
    await evaluate(`window.__lastDownload = null, document.getElementById('name').value = 'Lead: soft?', document.getElementById('save').click(), true`)
    await until("window.__lastDownload", "the download")
    expect(((await evaluate("window.__lastDownload")) as { name: string }).name).toBe("Lead_ soft_.patch")
    expect(await status()).toMatch(/^Saved Lead_ soft_\.patch/)
    expect(await evaluate("document.getElementById('name').value")).toBe("Lead_ soft_")
  }, 30_000)

  test("per-note render, typed values and randomize work without the server", async () => {
    if ((await evaluate("document.getElementById('livebtn').textContent")) === "Live audio: on") await evaluate("document.getElementById('livebtn').click(), true")
    await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'ACD'`, "ACD selected")
    await evaluate("window.__inserts.lastRender = null, document.getElementById('playbtn').click(), true")
    await until("window.__inserts.lastRender", "the per-note render")
    expect((await evaluate("window.__inserts.lastRender.peak")) as number).toBeGreaterThan(0.01)
    const typed = await evaluate(`(async () => { const m = await import('./static-api.js'); const meta = await (await m.staticFetch('/api/meta/ACD')).json()
      const r = await m.staticFetch('/api/typed', { method: 'POST', body: JSON.stringify({ engine: 'ACD', param: 0, text: meta.params[0].names ? meta.params[0].names[1] : String(meta.params[0].max), patch: meta.init }) })
      return { status: r.status, body: await r.json() } })()`) as { status: number; body: any }
    expect(typed.status).toBe(200)
    expect(typed.body.ok).toBe(true)
    await evaluate("document.getElementById('randgo').click(), true")
    await until(`/^Randomized|Nothing to randomize/.test(document.getElementById('status').textContent)`, "a randomize roll")
  }, 30_000)

  test("a file of an engine this site lacks is refused with a message", async () => {
    const bogus = join(dir, "bogus.patch")
    await Bun.write(bogus, "not a patch")
    await openFile(bogus)
    await until(`document.getElementById('status').textContent.startsWith('Open of bogus.patch failed')`, "the refusal")
  })

  const dropFiles = (files: { name: string; bytes: Uint8Array }[]) => evaluate(`(() => {
    const dt = new DataTransfer()
    for (const f of ${JSON.stringify(files.map((f) => ({ name: f.name, bytes: [...f.bytes] })))}) dt.items.add(new File([Uint8Array.from(f.bytes)], f.name))
    const fire = (type) => { const e = new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented }
    const entered = fire('dragenter'); fire('dragover')
    window.__dropVeil = { prevented: entered, shown: !document.getElementById('dropveil').hidden }
    window.__dropVeil.drop = fire('drop'); window.__dropVeil.afterDrop = !document.getElementById('dropveil').hidden
    return true })()`)
  const params = () => evaluate(`JSON.stringify([...document.querySelectorAll('.param input')].map((i) => i.value))`) as Promise<string>

  test("dropping a .patch file on the static page loads it through the wasm codec: engine switch, params, name, the drop hint clears", async () => {
    await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'ACD' && document.getElementById('status').textContent.startsWith('ACD')`, "ACD selected")
    await evaluate(`document.getElementById('init').click(), true`)
    await until(`document.getElementById('status').textContent === 'Init patch'`, "the init patch")
    await sleep(200)
    const fat = join(root, "public/defaults/FAT"), name = readdirFirst("FAT")
    const bytes = new Uint8Array(readFileSync(join(fat, name)))
    await dropFiles([{ name, bytes }, { name: "second.patch", bytes }])
    expect(await evaluate("window.__dropVeil")).toMatchObject({ prevented: true, shown: true, drop: true, afterDrop: false })
    expect(await evaluate("document.getElementById('dropveil').textContent")).toBe("Drop .patch to load")
    await until(`document.getElementById('status').textContent.startsWith('Opened')`, "the dropped file opened")
    expect(await evaluate("document.getElementById('engname').textContent")).toBe("FAT")
    expect(await evaluate("document.getElementById('name').value")).toBe(name.replace(/\.patch$/, ""))
    expect(await status()).toMatch(/2 files dropped, only the first \.patch was loaded/)
    const dropped = await params()
    // the same file through Open file gives the same params (one loader), and Save still downloads the dropped bytes
    await evaluate(`document.getElementById('init').click(), true`)
    await until(`document.getElementById('status').textContent === 'Init patch'`, "the init patch")
    await sleep(200)
    expect(await params()).not.toBe(dropped)
    await openFile(join(fat, name))
    await until(`document.getElementById('status').textContent.startsWith('Opened')`, "the file opened")
    await sleep(200)
    expect(await params()).toBe(dropped)
    await evaluate(`window.__lastDownload = null, document.getElementById('name').value = 'Dropped Save', document.getElementById('save').click(), true`)
    await until("window.__lastDownload", "the download")
    expect(Buffer.from(((await evaluate("window.__lastDownload")) as { bytes: number[] }).bytes).equals(Buffer.from(bytes))).toBe(true)
  }, 30_000)

  test("dropping a bad file on the static page keeps the current patch and says why", async () => {
    await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'ACD' && document.getElementById('status').textContent.startsWith('ACD')`, "ACD selected")
    await evaluate(`document.getElementById('init').click(), true`)
    await until(`document.getElementById('status').textContent === 'Init patch'`, "the init patch")
    await sleep(200)
    const p0 = await params(), name0 = await evaluate("document.getElementById('name').value")
    await dropFiles([{ name: "readme.txt", bytes: new TextEncoder().encode("hi") }])
    await until(`document.getElementById('status').textContent.includes('is not a .patch file')`, "the not-a-patch message")
    await dropFiles([{ name: "huge.patch", bytes: new Uint8Array(70_000) }])
    await until(`document.getElementById('status').textContent.startsWith('Open of huge.patch failed')`, "the size message")
    expect(await status()).toMatch(/too big/)
    await dropFiles([{ name: "junk.patch", bytes: new TextEncoder().encode("not a patch at all") }])
    await until(`document.getElementById('status').textContent.startsWith('Open of junk.patch failed')`, "the decode message")
    expect(await evaluate("document.getElementById('status').className")).toBe("err")
    expect(await evaluate("document.getElementById('engname').textContent")).toBe("ACD")
    expect(await params()).toBe(p0)
    expect(await evaluate("document.getElementById('name').value")).toBe(name0)
    expect(served.some((u) => u.includes("/api"))).toBe(false) // no server on this site
  }, 30_000)

  test("switching the engine clears the Save as name and an engine without bundled defaults gets a hint that fits a page with no folder", async () => {
    const engine = (JSON.parse(readFileSync(join(root, "public/defaults/index.json"), "utf8")).engines as Record<string, string[]>)
    const bare = ((await evaluate(`[...document.querySelectorAll('#engines button')].map((b) => b.dataset.engine)`)) as string[]).find((e) => !engine[e]?.length)!
    expect(bare).toBeDefined()
    await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'ACD' && [...document.getElementById('patches').options].some((o) => o.value)`, "the ACD list")
    await evaluate(`document.getElementById('name').value = 'Carried Over', true`)
    await evaluate(`document.querySelector('#engines button[data-engine="${bare}"]').click(), true`)
    await until(`document.getElementById('engname').textContent === '${bare}' && document.getElementById('patches').options[0]?.value === ''`, `the ${bare} list`)
    expect(await evaluate("document.getElementById('name').value")).toBe("")
    const hint = (await evaluate("document.getElementById('patches').options[0].textContent")) as string
    expect(hint).toMatch(/Init or Open file/)
    expect(hint).not.toMatch(/folder/)
  }, 30_000)

  // ---- the patch folder of the static site (File System Access API), the picker stubbed with an in-memory card (test/fixtures/fake-card.js)
  const fakeCardJs = readFileSync(join(root, "test/fixtures/fake-card.js"), "utf8").replace(/^export /gm, "")
  const tree = `window.__card.tree.Patches.ACD`

  test("Choose folder picks the card, the stock list stays, a stock patch saves into <card>/Patches/<ENGINE>/ and the folder list shows it", async () => {
    await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'ACD'`, "ACD selected")
    await evaluate(`${fakeCardJs}
      window.__card = fakeCard("SDCARD", { Patches: { ACD: {} }, "readme.txt": new Uint8Array(1) })
      window.showDirectoryPicker = async () => window.__card.handle
      window.__confirm = []; window.confirm = (m) => { window.__confirm.push(m); return window.__answer }
      document.getElementById('init').click(); document.getElementById('setdir').click(); true`)
    await until(`document.getElementById('source').hidden === false && document.getElementById('source').value === 'folder' && document.getElementById('status').textContent.startsWith('Folder set')`, "the folder to be set")
    expect(await evaluate(`document.getElementById('dir').value`)).toBe("SDCARD/Patches")
    expect(await status()).toContain("SDCARD/Patches/<ENGINE>/<name>.patch")
    expect(await evaluate(`document.getElementById('patches').options[0].value`)).toBe("") // the card has no ACD patch yet
    expect(await evaluate(`document.getElementById('stars').hidden`)).toBe(true)
    // the stock list is one switch away
    await evaluate(`(() => { const s = document.getElementById('source'); s.value = 'stock'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await until(`document.querySelectorAll('#patches option').length > 1`, "the stock list")
    const first = await evaluate(`document.getElementById('patches').options[0].value`) as string
    await evaluate(`(() => { const s = document.getElementById('patches'); s.value = ${JSON.stringify(first)}; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await until(`document.getElementById('name').value === ${JSON.stringify(first)}`, first + " to load")
    await evaluate(`window.__lastDownload = null, document.getElementById('name').value = 'From Stock', document.getElementById('save').click(), true`)
    await until(`document.getElementById('status').textContent.startsWith('Saved ')`, "the save")
    expect(await status()).toBe("Saved SDCARD/Patches/ACD/From Stock.patch")
    expect(await evaluate(`${tree}["From Stock.patch"].length`)).toBeGreaterThan(100)
    expect(await evaluate("window.__lastDownload")).toBeNull() // a folder save is no download
    await until(`document.getElementById('source').value === 'folder' && document.getElementById('patches').value === 'From Stock'`, "the saved patch in the folder list")
    expect(await evaluate(`[...document.querySelectorAll('#patches option')].map((o) => o.value).join('|')`)).toBe("From Stock")
    expect(await evaluate(`Object.keys(window.__card.tree)`)).toEqual(["Patches", "readme.txt"])
  }, 40_000)

  test("saving over a file of the card asks first: No leaves it, Yes replaces it", async () => {
    await evaluate(`${tree}["From Stock.patch"] = new Uint8Array([1]); window.__confirm = []; window.__answer = false; document.getElementById('save').click(), true`)
    await until(`window.__confirm.length === 1`, "the overwrite question")
    expect(await evaluate(`window.__confirm[0]`)).toContain("From Stock.patch exists")
    await sleep(300)
    expect(await evaluate(`${tree}["From Stock.patch"].length`)).toBe(1)
    await evaluate(`window.__answer = true; document.getElementById('save').click(), true`)
    await until(`${tree}["From Stock.patch"].length > 100`, "the overwrite")
    expect(await evaluate(`window.__confirm.length`)).toBe(2)
  })

  test("a patch of the card loads from the folder list, a refused permission gives a message and writes nothing", async () => {
    await evaluate(`document.getElementById('init').click(), true`)
    await evaluate(`(() => { const s = document.getElementById('patches'); s.value = 'From Stock'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await until(`document.getElementById('status').textContent.startsWith('Loaded From Stock')`, "the card patch to load")
    await evaluate(`window.__card.state.perm = 'prompt'; window.__card.state.deny = true; document.getElementById('name').value = 'Other'; document.getElementById('save').click(), true`)
    await until(`document.getElementById('status').textContent.includes('Write access')`, "the permission message")
    expect(await evaluate(`Object.keys(${tree})`)).toEqual(["From Stock.patch"])
    await evaluate(`window.__card.state.deny = false, true`)
  })

  test("a browser without showDirectoryPicker keeps the download Save and shows no folder box", async () => {
    const { identifier } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: "delete window.showDirectoryPicker; delete Window.prototype.showDirectoryPicker" }, session)
    try {
      await cdp.send("Page.navigate", { url: base }, session)
      await until(`document.querySelectorAll('#engines button').length > 0 && document.getElementById('patches').options.length > 0 && document.getElementById('patches').options[0].value !== ''`, "the page again")
      expect(await evaluate(`typeof window.showDirectoryPicker`)).toBe("undefined")
      expect(await evaluate("document.getElementById('dir').closest('.grp').hidden")).toBe(true)
      expect(await evaluate("document.getElementById('source').hidden")).toBe(true)
      expect(await evaluate("document.getElementById('save').textContent")).toBe("Save file")
      await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
      await until(`document.getElementById('engname').textContent === 'ACD'`, "ACD selected")
      await evaluate(`window.__lastDownload = null, document.getElementById('name').value = 'Plain', document.getElementById('save').click(), true`)
      await until("window.__lastDownload", "the download")
      expect((await evaluate("window.__lastDownload") as { name: string }).name).toBe("Plain.patch")
    } finally { await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }, session) }
  }, 40_000)

  // ---- OXIDE: needs the oxide module in the module set of the build (tracker-engines-os with a browser twin of OXIDE, v1.6.1), skipped without it
  const haveOxide = !!modulesDir && existsSync(join(modulesDir, "oxide/oxide.wasm"))
  const tapeRow = `[...document.querySelectorAll('.param')].find((r) => r.querySelector('.pname').textContent === 'Tape File')`
  test.skipIf(!haveOxide)("OXIDE is in the engine list, Tape File shows None and the bundled waves, and no file plays the engine's own oscillator", async () => {
    await evaluate(`document.querySelector('#engines button[data-engine="OXIDE"]').click(), true`)
    await until(`document.querySelector('#engines button[data-engine="OXIDE"]').classList.contains('on') && document.getElementById('engname').textContent === 'OXIDE' && ${tapeRow}?.querySelector('select')?.options.length > 0`, "OXIDE and its Tape File row")
    expect(await evaluate(`${tapeRow}.querySelector('select').options.length`)).toBe(144) // None and the 143 bundled waves, never a number
    expect(await evaluate(`${tapeRow}.querySelector('select').selectedOptions[0].textContent`)).toBe("None")
    expect(await evaluate(`${tapeRow}.querySelector('select').disabled`)).toBe(false) // no oscillator type gates the Tape File
    await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'ACD'`, "ACD selected")
  }, 60_000)

  test.skipIf(!haveOxide)("Tape File reads the Waves and the sample folder of a picked card, a pick plays the file and is saved with its path, and the saved patch loads again", async () => {
    // a one second tone as a 16 bit mono WAV, and a second file in the CE sample folder
    const wav = `(f) => { const n = 22050, b = new Uint8Array(44 + 2 * n), v = new DataView(b.buffer); b.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0); v.setUint32(4, 36 + 2 * n, true); b.set([..."WAVEfmt "].map((c) => c.charCodeAt(0)), 8); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 22050, true); v.setUint32(28, 44100, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); b.set([..."data"].map((c) => c.charCodeAt(0)), 36); v.setUint32(40, 2 * n, true); for (let i = 0; i < n; i++) v.setInt16(44 + 2 * i, Math.round(Math.sin(i * f) * 20000), true); return b }`
    // the test before reloaded the page without a folder picker: load it again with the browser's own
    await cdp.send("Page.navigate", { url: base }, session)
    await until(`document.querySelectorAll('#engines button').length > 0 && typeof window.showDirectoryPicker === 'function'`, "the page again")
    await evaluate(`document.querySelector('#engines button[data-engine="OXIDE"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'OXIDE'`, "OXIDE selected")
    await evaluate(`${fakeCardJs}
      window.__card = fakeCard("SDCARD", { Patches: { OXIDE: {} }, Waves: { "zz_kick_C2.wav": (${wav})(0.05) }, System: { Synths: { Samples: { OXIDE: { "zz_pad.wav": (${wav})(0.2) } } } } })
      window.showDirectoryPicker = async () => window.__card.handle
      window.__confirm = []; window.confirm = (m) => { window.__confirm.push(m); return true }
      document.getElementById('setdir').click(); true`)
    await until(`document.getElementById('status').textContent.startsWith('Tape File: 2 WAV files')`, "the card's WAV files in the list", 40000)
    const names = await evaluate(`[...${tapeRow}.querySelector('select').options].map((o) => o.textContent)`) as string[]
    expect(names.length).toBe(146) // None, the 143 bundled waves and the two of the card
    expect(names).toContain("zz_kick_C2")
    expect(names).toContain("zz_pad")
    const rms = (v: number) => evaluate(`(async () => {
      const api = await import("./static-api.js")
      const meta = await (await api.staticFetch("/api/meta/OXIDE")).json()
      const t = meta.params.findIndex((p) => p.name === 'Tape File'), values = meta.init.values.slice(); values[t] = ${v}
      const r = await api.staticFetch("/api/render", { method: "POST", body: JSON.stringify({ engine: "OXIDE", patch: { ...meta.init, values }, note: 48, seconds: 0.4, hold: 0.3 }) })
      return Number(r.headers.get("x-render-rms"))
    })()`) as Promise<number>
    expect(await rms(0)).toBeGreaterThan(0.001) // no file: the fallback oscillator sounds
    const at = names.indexOf("zz_kick_C2")
    await evaluate(`(() => { const s = ${tapeRow}.querySelector('select'); s.value = '${at}'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await until(`${tapeRow}.querySelector('select').selectedOptions[0].textContent === 'zz_kick_C2'`, "the card file picked")
    expect(await rms(at)).toBeGreaterThan(0.001)
    await evaluate(`document.getElementById('name').value = 'Tape Pick', document.getElementById('save').click(), true`)
    await until(`document.getElementById('status').textContent.startsWith('Saved ')`, "the save")
    const bytes = await evaluate(`Array.from(window.__card.tree.Patches.OXIDE["Tape Pick.patch"])`) as number[]
    expect(new TextDecoder().decode(new Uint8Array(bytes))).toContain("zz_kick_C2.wav") // the path is stored next to the index (field 101)
    await evaluate(`document.getElementById('init').click(), true`)
    await evaluate(`(() => { const s = document.getElementById('patches'); s.value = 'Tape Pick'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await until(`document.getElementById('status').textContent.startsWith('Loaded Tape Pick') && ${tapeRow}.querySelector('select').selectedOptions[0].textContent === 'zz_kick_C2'`, "the saved patch loaded with its file")
    await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'ACD'`, "ACD selected")
  }, 120_000)

  test.skipIf(!haveOxide)("a WAV picked by hand (a browser without a folder picker) joins the list, is selected and plays", async () => {
    await evaluate(`document.querySelector('#engines button[data-engine="OXIDE"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'OXIDE' && ${tapeRow}?.querySelector('input[data-tape]')`, "OXIDE and the WAV button")
    const tmpWav = join(dir, "hand_pick.wav")
    const n = 8000, b = new Uint8Array(44 + 2 * n), v = new DataView(b.buffer)
    b.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0); v.setUint32(4, 36 + 2 * n, true); b.set([..."WAVEfmt "].map((c) => c.charCodeAt(0)), 8); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
    v.setUint32(24, 44100, true); v.setUint32(28, 88200, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); b.set([..."data"].map((c) => c.charCodeAt(0)), 36); v.setUint32(40, 2 * n, true)
    for (let i = 0; i < n; i++) v.setInt16(44 + 2 * i, Math.round(Math.sin(i * 0.1) * 20000), true)
    await Bun.write(tmpWav, b)
    const { result } = await cdp.send("Runtime.evaluate", { expression: `${tapeRow}.querySelector('input[data-tape]')` }, session)
    await cdp.send("DOM.setFileInputFiles", { files: [tmpWav], objectId: result.objectId }, session)
    await until(`${tapeRow}.querySelector('select').selectedOptions[0].textContent === 'hand_pick'`, "the picked WAV selected")
    expect(await status()).toContain("Tape File plays hand_pick.wav (8000 frames at 44100 Hz)")
    await evaluate(`document.querySelector('#engines button[data-engine="ACD"]').click(), true`)
    await until(`document.getElementById('engname').textContent === 'ACD'`, "ACD selected")
  }, 60_000)

  test("a start that failed (a 404 on static-config.json) is tried again on the next call, a good start is kept", async () => {
    // a second copy of the module (its own start state): the first fetch of static-config.json answers 404, the rest go through
    const out = await evaluate(`(async () => {
      const real = window.fetch; let cfg = 0
      window.fetch = (u, o) => String(u).includes('static-config.json') && cfg++ === 0 ? Promise.resolve(new Response('no', { status: 404, statusText: 'Not Found' })) : real(u, o)
      try {
        const m = await import('./static-api.js?retry=1')
        const first = await m.boot().then(() => 'ok', (e) => e.message)
        const second = await m.boot().then((b) => b.served.length, (e) => e.message)
        const fetched = cfg
        await m.boot()
        return { first, second, fetched, again: cfg }
      } finally { window.fetch = real }
    })()`) as { first: string; second: number | string; fetched: number; again: number }
    expect(out.first).toMatch(/^static-config\.json: 404/)
    expect(out.second).toBeGreaterThan(0)
    expect(out.fetched).toBe(2)
    expect(out.again).toBe(2) // the good start is kept
  }, 60_000)

  test("every request stayed under the project path and none went to /api", () => {
    expect(served.length).toBeGreaterThan(10)
    expect(served.filter((p) => !p.startsWith(`/${SITE}/`) && p !== "/favicon.ico")).toEqual([]) // the browser's own favicon probe is not the page's
    expect(served.filter((p) => p.includes("/api/"))).toEqual([])
  })
})

function readdirFirst(engine: string): string {
  const names = JSON.parse(readFileSync(join(root, "public/defaults/index.json"), "utf8")).engines[engine] as string[]
  return names[0] + ".patch"
}
