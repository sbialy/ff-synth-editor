// A poly_host that exits does not take the server down for good: the request it failed reports the exit, the next one starts a new process.
// The host here is a shell script that dies on its first request and answers every request of the next process.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { HostClient } from "../server/host"

describe("poly_host exits", () => {
  let dir: string, bin: string
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "host-restart-"))
    bin = join(dir, "fake-host.sh")
    writeFileSync(bin, `#!/bin/sh\nif [ ! -f "${dir}/crashed" ]; then read l; : > "${dir}/crashed"; exit 3; fi\nwhile read l; do echo '{"ok":true,"pid":'$$'}'; done\n`)
    chmodSync(bin, 0o755)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  test("the request in flight fails with the exit code, the next request starts a new process and is answered", async () => {
    const host = new HostClient(bin)
    try {
      await expect(host.request({ cmd: "ping" })).rejects.toThrow("poly_host exited (3)")
      const a = await host.request({ cmd: "ping" })
      expect(a.ok).toBe(true)
      expect((await host.request({ cmd: "ping" })).pid).toBe(a.pid) // the same new process, not one per request
    } finally { host.close() }
  }, 20_000)

  test("a closed client does not start a process again", async () => {
    const host = new HostClient(bin)
    expect((await host.request({ cmd: "ping" })).ok).toBe(true)
    host.close()
    await expect(host.request({ cmd: "ping" })).rejects.toThrow("poly_host exited")
  }, 20_000)
})
