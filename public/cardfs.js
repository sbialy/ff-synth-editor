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
  for (const [n, h] of await entries(dir)) if (h.kind === "file" && n === name + ".patch") return new Uint8Array(await (await h.getFile()).arrayBuffer())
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
  if (!overwrite && (await entries(dir)).some(([n, h]) => h.kind === "file" && n === file)) throw new Error("exists")
  const w = await (await dir.getFileHandle(file, { create: true })).createWritable()
  try { await w.write(bytes) } finally { await w.close() }
  return `${folder.label}/${dir.name}/${file}`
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
