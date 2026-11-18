// Screenshot of the ALCO page with the wave names (bun scripts/screenshot-waves.ts [out.png]): a patch folder with the firmware-written patch of
// test/fixtures/waves/ref.patch (A File AKWF_0451, B File by a subfolder path resolved to AKWF_0151), loaded in headless Chrome, the wave rows in view.
import { existsSync, mkdirSync, mkdtempSync, copyFileSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { startServer } from "../server/index"
import { ensureBuilt } from "../test/helpers"

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
if (!existsSync(CHROME)) throw new Error("Chrome not found, set CHROME")
const out = resolve(process.argv[2] ?? "docs/screenshots/alco-waves.png")
mkdirSync(dirname(out), { recursive: true })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
await ensureBuilt()
const dir = mkdtempSync(join(tmpdir(), "pse-waves-")), profile = mkdtempSync(join(tmpdir(), "pse-chrome-"))
mkdirSync(join(dir, "ALCO"), { recursive: true })
copyFileSync(join(import.meta.dir, "../test/fixtures/waves/ref.patch"), join(dir, "ALCO/Firmware ref.patch"))
copyFileSync(join(import.meta.dir, "../test/fixtures/waves/missing.patch"), join(dir, "ALCO/Firmware missing.patch"))
const srv = await startServer({ port: 0, dir })
const chrome = Bun.spawn([CHROME, "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--mute-audio", "about:blank"], { stdout: "ignore", stderr: "ignore" })
let port = ""
for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0] } catch {} }
const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
const ws = new WebSocket(version.webSocketDebuggerUrl)
await new Promise<void>((res) => { ws.onopen = () => res() })
let id = 0
const waiting = new Map<number, (m: any) => void>()
ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id && waiting.has(m.id)) { waiting.get(m.id)!(m); waiting.delete(m.id) } }
const send = (method: string, params: object = {}, sessionId?: string): Promise<any> => new Promise((res, rej) => {
  const n = ++id; waiting.set(n, (m) => (m.error ? rej(new Error(method + ": " + m.error.message)) : res(m.result)))
  ws.send(JSON.stringify({ id: n, method, params, sessionId }))
})
try {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" })
  const session = (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId
  const ev = async (expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, session)).result.value
  const until = async (expr: string, what: string) => { for (let i = 0; i < 150; i++) { if (await ev(expr).catch(() => false)) return; await sleep(100) } throw new Error("timed out: " + what) }
  await send("Page.enable", {}, session)
  await send("Runtime.enable", {}, session)
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false }, session)
  await send("Page.navigate", { url: srv.url + "/" }, session)
  await until(`!!document.querySelector('#engines button[data-engine=ALCO]')`, "the ALCO button")
  await ev(`document.querySelector('#engines button[data-engine=ALCO]').click()`)
  await until(`document.getElementById('engname').textContent === 'ALCO' && document.querySelectorAll('.param').length >= 72`, "ALCO " + await ev(`document.querySelectorAll('.param').length + ' ' + document.getElementById('status').textContent`))
  await until(`[...document.querySelectorAll('#patches option')].some((o) => o.value === 'Firmware ref')`, "the patch list")
  await ev(`(() => { const s = document.getElementById('patches'); s.value = 'Firmware ref'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await until(`document.getElementById('name').value === 'Firmware ref'`, "the patch")
  await sleep(600)
  const row = `[...document.querySelectorAll('.param')].find((r) => r.querySelector('.pname').textContent === 'A File')`
  await ev(`${row}.scrollIntoView({ block: 'center' })`)
  await sleep(400)
  const shown = await ev(`['A File', 'B File'].map((n) => n + ' = ' + [...document.querySelectorAll('.param')].find((r) => r.querySelector('.pname').textContent === n).querySelector('select').selectedOptions[0].textContent).join(', ')`)
  console.log(shown)
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }, session)
  writeFileSync(out, Buffer.from(shot.data, "base64"))
  console.log("wrote", out)
} finally {
  try { await Promise.race([send("Browser.close"), sleep(1500)]) } catch {}
  chrome.kill(); srv.stop()
  Bun.spawnSync(["pkill", "-f", profile])
}
process.exit(0)
