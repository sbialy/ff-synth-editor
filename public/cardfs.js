// The patch folder of the static site (GitHub Pages): the File System Access API (Chrome and Edge on the desktop). The user picks the SD card root or its
// Patches folder, patches are listed from and saved into <card>/Patches/<ENGINE>/<name>.patch, the same layout the server uses. Browsers without
// showDirectoryPicker (Safari, Firefox) keep the download save: supported() is false there and the page shows nothing of this.
// Everything takes the handle (or the window) as an argument, so the page tests can stub it. The picked folder is kept in IndexedDB so the next visit
// only asks for permission again (the browser does not allow more than that).

export const supported = (win = globalThis) => typeof win.showDirectoryPicker === "function"

const isDir = (h) => h?.kind === "directory"
const lower = (s) => String(s).toLowerCase()

/** The entries of a directory handle as [name, handle] pairs. */
async function entries(dir) {
  const out = []
  for await (const [name, handle] of dir.entries()) out.push([name, handle])
  return out
}

/** The child directory called `name` in any letter case (a card folder may be called acd), or null. */
async function childDir(dir, name) {
  for (const [n, h] of await entries(dir)) if (isDir(h) && lower(n) === lower(name)) return h
  return null
}

/** The file called `name` in a directory as [name, handle]: the exact name first, else the same name in another letter case (Lead.PATCH, lead.patch), or null. */
async function fileNamed(dir, name) {
  const files = (await entries(dir)).filter(([, h]) => h.kind === "file")
  return files.find(([n]) => n === name) ?? files.find(([n]) => lower(n) === lower(name)) ?? null
}

/**
 * The Patches folder of a picked folder: the folder itself when it is called Patches, else its Patches child (any letter case), else a
 * lazy one that is created on the first save. Returns { get(create), label }.
 */
export async function patchesOf(picked) {
  if (lower(picked.name) === "patches") return { get: async () => picked, label: `${picked.name}` }
  const inner = await childDir(picked, "Patches")
  if (inner) return { get: async () => inner, label: `${picked.name}/${inner.name}` }
  return { get: async (create) => (create ? picked.getDirectoryHandle("Patches", { create: true }) : null), label: `${picked.name}/Patches` }
}

/** The patch names (no .patch) of one engine, sorted. An engine folder that does not exist is an empty list. */
export async function listPatches(folder, engine) {
  const patches = await folder.get(false)
  const dir = patches && (await childDir(patches, engine))
  if (!dir) return []
  return (await entries(dir)).filter(([n, h]) => h.kind === "file" && lower(n).endsWith(".patch") && !n.startsWith(".")).map(([n]) => n.slice(0, -6)).sort((a, b) => a.localeCompare(b))
}

/** The bytes of one patch of the folder. */
export async function readPatch(folder, engine, name) {
  const patches = await folder.get(false)
  const dir = patches && (await childDir(patches, engine))
  if (!dir) throw new Error(`no ${engine} folder in ${folder.label}`)
  const found = await fileNamed(dir, name + ".patch")
  if (found) return new Uint8Array(await (await found[1].getFile()).arrayBuffer())
  throw new Error(`no patch named ${name} in ${folder.label}/${engine}`)
}

/**
 * Writes <Patches>/<ENGINE>/<name>.patch. Without `overwrite` an existing file is never touched: it throws an Error whose message is "exists", as the server does.
 * Returns the path shown to the user.
 */
export async function writePatch(folder, engine, name, bytes, overwrite = false) {
  const patches = await folder.get(true)
  const dir = (await childDir(patches, engine)) ?? (await patches.getDirectoryHandle(engine, { create: true }))
  const file = name + ".patch"
  // a card is FAT or exFAT: Lead.patch and lead.patch are one file there, so a name that differs only in letter case exists too (the browser would open that
  // file and replace it unasked). An overwrite goes to the file that is there, under the name it has
  const there = await fileNamed(dir, file)
  if (!overwrite && there) throw new Error("exists")
  const w = await (there?.[1] ?? (await dir.getFileHandle(file, { create: true }))).createWritable()
  try { await w.write(bytes) } finally { await w.close() }
  return `${folder.label}/${dir.name}/${there?.[0] ?? file}`
}

/** True once the page may read and write the folder; asks (a user gesture is needed) when `ask`. */
export async function permitted(handle, ask = false) {
  const opts = { mode: "readwrite" }
  if ((await handle.queryPermission?.(opts)) === "granted") return true
  return ask ? (await handle.requestPermission?.(opts)) === "granted" : false
}

// ---- the remembered folder (IndexedDB): only the handle, so the next visit asks for permission again instead of the folder
const DB = "ff-synth-editor", STORE = "handles", KEY = "card"
const idb = (fn, win = globalThis) => new Promise((resolve, reject) => {
  const open = win.indexedDB.open(DB, 1)
  open.onupgradeneeded = () => open.result.createObjectStore(STORE)
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    let tx, req
    try { tx = open.result.transaction(STORE, "readwrite"); req = fn(tx.objectStore(STORE)) } catch (e) { open.result.close(); reject(e); return }
    tx.oncomplete = () => { open.result.close(); resolve(req.result) }
    tx.onerror = tx.onabort = () => reject(tx.error)
  }
})
/** Remembers the picked folder; never an error (no IndexedDB, a private window). */
export const remember = (handle, win = globalThis) => idb((s) => s.put(handle, KEY), win).catch(() => {})
/** The remembered folder, or null. */
export const recall = (win = globalThis) => idb((s) => s.get(KEY), win).then((h) => (isDir(h) ? h : null), () => null)
export const forget = (win = globalThis) => idb((s) => s.delete(KEY), win).catch(() => {})

// ---- the Tape File list of a picked card (OXIDE): /Waves and the CE sample folder System/Synths/Samples, every .wav of either, one folder deep, as the firmware lists them

const wavOk = (n) => /\.wav$/i.test(n) && !n.startsWith(".") && n.length > 4

/** The WAV files of a directory and of its subfolders one level down as { path (relative, '/'), handle }, sorted by path in byte order. */
async function wavesIn(dir) {
  const out = []
  for (const [n, h] of await entries(dir)) {
    if (n.startsWith(".")) continue
    if (h.kind === "file" && wavOk(n)) out.push({ path: n, handle: h })
    else if (isDir(h)) for (const [m, g] of await entries(h)) if (g.kind === "file" && wavOk(m) && !m.startsWith(".")) out.push({ path: `${n}/${m}`, handle: g })
  }
  return out
}

/**
 * The files the Tape File can pick on a picked folder: <card>/Waves, then CE's <card>/System/Synths/Samples. A picked Patches folder has neither (the page then says so).
 * /Waves wins a path both have. Returns { files: [{ path, handle }] sorted by path, waves: n of /Waves, ce: n of the CE folder }.
 */
export async function listWaveFiles(picked) {
  const waves = await childDir(picked, "Waves")
  let ce = null
  const system = await childDir(picked, "System")
  const synths = system && (await childDir(system, "Synths"))
  ce = synths && (await childDir(synths, "Samples"))
  const w = waves ? await wavesIn(waves) : [], c = ce ? await wavesIn(ce) : []
  const have = new Set(w.map((f) => f.path))
  const files = [...w, ...c.filter((f) => !have.has(f.path))].filter((f) => f.path.length < 48).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { files, waves: w.length, ce: c.length }
}

/** The leading bytes of a WAV a list entry names: enough for the header and SAMPLE_FRAMES frames of any format the Tape File reads (24 bit stereo). */
export async function readWaveHead(entry, limit = (1 << 18) + 4096) {
  const f = await entry.handle.getFile()
  return new Uint8Array(await f.slice(0, limit).arrayBuffer())
}
