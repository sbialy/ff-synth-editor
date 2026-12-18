// The curated wave set (public/waves: 143 AKWF-FREE single cycle waves, CC0, flat, MANIFEST.txt with sha256) and everything the editor does with it:
//  - loadWaveSet: the files, each checked against MANIFEST.txt (size and sha256), parsed to mono int16
//  - buildWaveBlob / attachWaves: the set in the wasm host's PLUG_EXT_FILES service (host/modules.cpp ffm_waves_load), for ALCO's A File and B File
//  - waveLabel: what a wave file parameter shows. The wording is the firmware's (tracker-ff open_cold.cpp waveLabel): never a number, "Sine" for no file,
//    "Missing" for an index past the list, "? name" for a stored path the set does not have, the base name without ".wav" cut in the middle over 20 characters
// No DOM and no fetch of its own: the page, the server, the AudioWorklet and the tests all use it. `read(name)` returns the bytes of a file of public/waves.

export const WAVE_PATH = 48          // PLUG_FILES_PATH: a path with its NUL
export const WAVE_FRAMES = 2048      // PLUG_FILES_FRAMES: the longest wave the host delivers
export const WAVE_LABEL = 20         // the width of a name in the firmware's value column
export const SAMPLE_FRAMES = 32768   // PLUG_SAMPLE_FRAMES: what the host keeps of a Tape File per part, 64 KB of int16, 0.74 s at 44.1 kHz. A longer file plays its first 0.74 s
export const SAMPLE_PATH = 48         // PLUG_FILES_PATH
export const SAMPLE_MAX = 1024        // PLUG_FILES_MAX: entries of the list
export const TAPE_PARAM = "Tape File" // OXIDE's sample slot: a wave file row whose value 0 is "None" (the engine then plays its own oscillator), not "Sine"
export const zeroWord = (p) => (p?.name === TAPE_PARAM ? "None" : "Sine")

/** Wave file parameters are the ones shaped as an integer 0..1024 named "<x> File" (the firmware's waveFileShape: ALCO A File, B File). */
export const isWaveParam = (p) => !!p && p.name?.length > 5 && p.name.endsWith(" File") && p.min === 0 && p.max === 1024 && !p.names

/** MANIFEST.txt: lines "sha256  bytes  file  folder", comments start with #. */
export function parseManifest(text) {
  const rows = []
  for (const line of text.split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue
    const [sha256, bytes, file] = line.trim().split(/\s+/)
    if (!/^[0-9a-f]{64}$/.test(sha256) || !Number.isInteger(Number(bytes)) || !file) throw new Error(`waves/MANIFEST.txt: bad line "${line}"`)
    rows.push({ sha256, bytes: Number(bytes), file })
  }
  return rows
}

async function sha256Hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("")
}

/** A RIFF WAVE the host reads from the curated set: PCM 16 bit, mono. Returns the samples. */
export function parseWav(bytes, name = "wave") {
  return parseWavRate(bytes, name).pcm
}

/** parseWav with the file's sample rate: the AKWF files are 44,100 Hz. */
export function parseWavRate(bytes, name = "wave") {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3])
  if (bytes.length < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error(`${name}: not a RIFF WAVE`)
  let fmt = null, data = null
  for (let o = 12; o + 8 <= bytes.length;) {
    const id = tag(o), len = v.getUint32(o + 4, true)
    if (id === "fmt ") fmt = { format: v.getUint16(o + 8, true), channels: v.getUint16(o + 10, true), rate: v.getUint32(o + 12, true), bits: v.getUint16(o + 22, true) }
    else if (id === "data") { data = bytes.subarray(o + 8, Math.min(bytes.length, o + 8 + len)); break }
    o += 8 + len + (len & 1)
  }
  if (!fmt || !data) throw new Error(`${name}: no fmt or data chunk`)
  if (fmt.format !== 1 || fmt.channels !== 1 || fmt.bits !== 16) throw new Error(`${name}: the curated set is mono 16 bit PCM`)
  const n = data.length >> 1
  if (n < 1 || n > WAVE_FRAMES) throw new Error(`${name}: ${n} frames, the host takes 1..${WAVE_FRAMES}`)
  const out = new Int16Array(n)
  for (let i = 0; i < n; i++) out[i] = (data[2 * i] | (data[2 * i + 1] << 8)) << 16 >> 16
  return { pcm: out, rate: fmt.rate || 44100 }
}

/**
 * A WAV a user hands the Tape File (any card file): the FIRST channel as mono int16 (the firmware's read_wave), cut to SAMPLE_FRAMES, with the file's own rate.
 * 8 bit unsigned, 16, 24 and 32 bit PCM and 32 bit float are read (a plain or extensible header). Returns { pcm, rate, frames } where frames is the whole length
 * of the file, or throws with the reason (not a WAV, a format the host does not read, no samples).
 */
export function parseSampleWav(bytes, name = "sample") {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3])
  if (bytes.length < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error(`${name}: not a WAV file`)
  let fmt = null, data = null
  for (let o = 12; o + 8 <= bytes.length;) {
    const id = tag(o), len = v.getUint32(o + 4, true)
    if (id === "fmt " && o + 24 <= bytes.length) {
      fmt = { format: v.getUint16(o + 8, true), channels: v.getUint16(o + 10, true), rate: v.getUint32(o + 12, true), bits: v.getUint16(o + 22, true) }
      // WAVE_FORMAT_EXTENSIBLE: the sub format GUID starts with the real tag (plug_files.h: 1 PCM, 3 float). Read as plain integers, a float file is noise
      if (fmt.format === 0xfffe && len >= 26 && o + 8 + 26 <= bytes.length) fmt.format = v.getUint16(o + 8 + 24, true)
    }
    else if (id === "data") { data = bytes.subarray(o + 8, Math.min(bytes.length, o + 8 + len)); break }
    o += 8 + len + (len & 1)
  }
  if (!fmt || !data) throw new Error(`${name}: no fmt or data chunk`)
  const isFloat = fmt.format === 3
  const bytesPer = fmt.bits >> 3
  if (!fmt.channels || ![8, 16, 24, 32].includes(fmt.bits) || !(fmt.format === 1 || fmt.format === 3) || (isFloat && fmt.bits !== 32)) throw new Error(`${name}: a format the Tape File does not read (${fmt.bits} bit, format ${fmt.format})`)
  const stride = bytesPer * fmt.channels
  const total = Math.floor(data.length / stride)
  if (total < 1) throw new Error(`${name}: no samples`)
  const n = Math.min(total, SAMPLE_FRAMES)
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const pcm = new Int16Array(n)
  for (let i = 0; i < n; i++) {
    const o = i * stride
    let x
    if (fmt.bits === 8) x = (data[o] - 128) << 8
    else if (fmt.bits === 16) x = dv.getInt16(o, true)
    else if (fmt.bits === 24) x = ((data[o] | (data[o + 1] << 8) | (data[o + 2] << 16)) << 8) >> 16
    else if (isFloat) x = Math.max(-32768, Math.min(32767, Math.round(dv.getFloat32(o, true) * 32768)))
    else x = dv.getInt32(o, true) >> 16
    pcm[i] = x
  }
  return { pcm, rate: fmt.rate || 44100, frames: total }
}

/**
 * The set: every file of MANIFEST.txt read, its size and sha256 checked, parsed. Throws when a file is missing or differs (a half set is never served).
 * Returns { files: [{ path, pcm }] sorted by path in byte order (the firmware's list order: the index of a file is its place + 1), names }.
 */
export async function loadWaveSet(read) {
  const rows = parseManifest(new TextDecoder().decode(await read("MANIFEST.txt")))
  if (!rows.length) throw new Error("waves/MANIFEST.txt lists no file")
  const files = await Promise.all(rows.map(async (r) => {
    const bytes = new Uint8Array(await read(r.file))
    if (bytes.length !== r.bytes) throw new Error(`${r.file}: ${bytes.length} bytes, the manifest says ${r.bytes}`)
    if ((await sha256Hex(bytes)) !== r.sha256) throw new Error(`${r.file}: sha256 differs from the manifest`)
    const w = parseWavRate(bytes, r.file)
    return { path: r.file, pcm: w.pcm, rate: w.rate }
  }))
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { files, names: files.map((f) => f.path) }
}

/** The set as the host's ffm_waves_load takes it: u32 count, then per file 48 bytes of path (NUL padded), u32 frames, the int16 frames. */
export function buildWaveBlob(set) {
  const size = 4 + set.files.reduce((n, f) => n + WAVE_PATH + 4 + 2 * f.pcm.length, 0)
  const out = new Uint8Array(size), v = new DataView(out.buffer)
  let o = 0
  v.setUint32(o, set.files.length, true); o += 4
  for (const f of set.files) {
    if (f.path.length >= WAVE_PATH) throw new Error(`${f.path}: path too long`)
    for (let i = 0; i < f.path.length; i++) out[o + i] = f.path.charCodeAt(i)
    o += WAVE_PATH
    v.setUint32(o, f.pcm.length, true); o += 4
    for (let i = 0; i < f.pcm.length; i++, o += 2) v.setInt16(o, f.pcm[i], true)
  }
  return out
}

/** Hands a blob (buildWaveBlob) to a wasm host (the Emscripten module M). Returns the file count, throws when the host refuses the blob. */
export function attachWaves(M, blob) {
  const p = M._malloc(blob.length)
  if (!p) throw new Error("out of memory")
  try {
    M.HEAPU8.set(blob, p)
    const n = M._ffm_waves_load(p, blob.length)
    if (n < 0) throw new Error("the host refused the wave set")
    return n
  } finally { M._free(p) }
}

/** The Tape File list as the host's ffm_samples_load takes it: u32 count, then per file 48 bytes of path (NUL padded), u32 rate, u32 frames (1..SAMPLE_FRAMES), the int16 frames. */
export function buildSampleBlob(files) {
  const list = files.slice(0, SAMPLE_MAX)
  const size = 4 + list.reduce((n, f) => n + SAMPLE_PATH + 8 + 2 * Math.min(f.pcm.length, SAMPLE_FRAMES), 0)
  const out = new Uint8Array(size), v = new DataView(out.buffer)
  let o = 0
  v.setUint32(o, list.length, true); o += 4
  for (const f of list) {
    if (f.path.length >= SAMPLE_PATH) throw new Error(`${f.path}: path too long`)
    for (let i = 0; i < f.path.length; i++) out[o + i] = f.path.charCodeAt(i)
    o += SAMPLE_PATH
    const n = Math.min(f.pcm.length, SAMPLE_FRAMES)
    v.setUint32(o, f.rate || 44100, true); o += 4
    v.setUint32(o, n, true); o += 4
    for (let i = 0; i < n; i++, o += 2) v.setInt16(o, f.pcm[i], true)
  }
  return out
}

/** Hands a sample blob (buildSampleBlob) to a wasm host. Returns the file count, throws when the host refuses it. */
export function attachSamples(M, blob) {
  const p = M._malloc(blob.length)
  if (!p) throw new Error("out of memory")
  try {
    M.HEAPU8.set(blob, p)
    const n = M._ffm_samples_load(p, blob.length)
    if (n < 0) throw new Error("the host refused the sample list")
    return n
  } finally { M._free(p) }
}

/** The Tape File list: the bundled wave set and the files the user picked (a card's /Waves and sample folder, or one WAV), sorted by path, a picked file wins a name clash. */
export function tapeFiles(set, picked = []) {
  const byPath = new Map((set?.files ?? []).map((f) => [f.path, f]))
  for (const f of picked) byPath.set(f.path, f)
  return [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

const baseOf = (path) => path.slice(path.lastIndexOf("/") + 1)
const stem = (name) => (/\.wav$/i.test(name) && name.length > 4 ? name.slice(0, -4) : name)

/** A name over `limit` characters cut in the middle: the head, "~", the last 10 (the distinguishing number stays visible). */
export function cutName(name, limit = WAVE_LABEL) {
  if (name.length <= limit) return name
  return name.slice(0, limit - 11) + "~" + name.slice(name.length - 10)
}

/** The set has the file the stored path names: the exact path or its base name directly in the flat set (plug_files.h waveListHas). */
export const waveListHas = (names, path) => names.includes(path) || names.includes(baseOf(path))

/** The path in force: a stored reference counts only while the parameter still has the value it was stored with (OpenPatch::waveRef). */
export function refInForce(patch, param) {
  const r = patch?.waves?.find((w) => w.param === param)
  return r && Math.round(patch.values[param]) === r.index ? r : null
}

/**
 * What a wave file parameter shows. value: the parameter's stored value, ref: the reference in force or null, names: the sorted paths of the set.
 * The path in force wins (it is what the engine plays), else the file at the value (value - 1).
 */
export function waveLabel(value, ref, names, zero = "Sine") {
  let path
  if (ref) path = ref.path
  else {
    const u = Math.round(value)
    if (u <= 0) return zero
    if (u > names.length) return "Missing"
    path = names[u - 1]
  }
  const shown = stem(baseOf(path))
  return ref && !waveListHas(names, path) ? "? " + cutName(shown, WAVE_LABEL - 2) : cutName(shown, WAVE_LABEL)
}

/**
 * The patch after the user picked a wave in the list (value 0 = Sine, k = the k-th file): the value and its reference. A pick of a file stores the
 * path with the index (the editor is one of the writers of field 101, the firmware's own editor never writes it), a pick of Sine drops the reference.
 */
export function pickWave(patch, param, k, names) {
  const waves = (patch.waves ?? []).filter((w) => w.param !== param)
  patch.values[param] = k
  if (k > 0 && k <= names.length) waves.push({ param, path: names[k - 1], index: k })
  waves.sort((a, b) => a.param - b.param)
  if (waves.length) patch.waves = waves
  else delete patch.waves
  return patch
}
