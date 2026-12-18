// An in-memory stand-in for a File System Access directory handle (what showDirectoryPicker returns), for test/cardfs.test.ts and the page tests.
// A tree is { name: Uint8Array | subtree }. `state.perm` is what queryPermission answers ("granted" or "prompt"), requestPermission moves it to "granted"
// unless state.deny is set. Files and folders are real objects the page can ask again: kind, name, entries(), getFileHandle, getDirectoryHandle, getFile, createWritable.
// `state.foldCase` makes the names case-insensitive and case-preserving, as the FAT and exFAT of a real card are: asking for lead.patch gives Lead.patch.
const keyOf = (tree, n, state) => (state.foldCase && !(n in tree) ? Object.keys(tree).find((k) => k.toLowerCase() === n.toLowerCase()) ?? n : n)
function dirOf(name, tree, state) {
  return {
    kind: "directory", name,
    async *entries() { for (const [n, v] of Object.entries(tree)) yield [n, v instanceof Uint8Array ? fileOf(n, tree, state) : dirOf(n, v, state)] },
    async getDirectoryHandle(asked, o = {}) {
      const n = keyOf(tree, asked, state)
      if (!(n in tree)) { if (!o.create) throw new DOMException("not found", "NotFoundError"); tree[n] = {} }
      return dirOf(n, tree[n], state)
    },
    async getFileHandle(asked, o = {}) {
      const n = keyOf(tree, asked, state)
      if (!(n in tree)) { if (!o.create) throw new DOMException("not found", "NotFoundError"); tree[n] = new Uint8Array(0) }
      return fileOf(n, tree, state)
    },
    async queryPermission() { return state.perm },
    async requestPermission() { if (!state.deny) state.perm = "granted"; return state.perm },
  }
}
function fileOf(name, tree, state) {
  return {
    kind: "file", name,
    async getFile() { const b = tree[name]; return { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), slice: (from, to) => ({ arrayBuffer: async () => b.buffer.slice(b.byteOffset + from, b.byteOffset + Math.min(to ?? b.byteLength, b.byteLength)) }) } },
    async createWritable() {
      let data = new Uint8Array(0)
      return { async write(b) { data = new Uint8Array(b) }, async close() { tree[name] = data } }
    },
  }
}
/** { handle, tree, state }: handle is the picked folder called `name`. */
export function fakeCard(name, tree = {}, state = { perm: "granted", deny: false }) {
  return { handle: dirOf(name, tree, state), tree, state }
}
