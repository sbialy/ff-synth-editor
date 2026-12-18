// public/cardfs.js: the patch folder of the static site (File System Access API), on an in-memory directory handle.
import { expect, test } from "bun:test"
// @ts-ignore plain js module
import * as cardfs from "../public/cardfs.js"
// @ts-ignore plain js module
import { fakeCard } from "./fixtures/fake-card.js"

const b = (...n: number[]) => new Uint8Array(n)

test("supported only where showDirectoryPicker exists (Safari and Firefox keep the download)", () => {
  expect(cardfs.supported({})).toBe(false)
  expect(cardfs.supported({ showDirectoryPicker() {} })).toBe(true)
})

test("patchesOf: a card root uses its Patches (any letter case), a Patches folder is itself, a bare folder gets Patches on the first save", async () => {
  const root = fakeCard("CARD", { patches: { ACD: {} }, "notes.txt": b(1) })
  const f = await cardfs.patchesOf(root.handle)
  expect(f.label).toBe("CARD/patches")
  expect((await f.get(false)).name).toBe("patches")
  const own = fakeCard("Patches", { ACD: {} })
  expect((await (await cardfs.patchesOf(own.handle)).get(false)).name).toBe("Patches")
  const bare = fakeCard("SD", {})
  const lazy = await cardfs.patchesOf(bare.handle)
  expect(lazy.label).toBe("SD/Patches")
  expect(await lazy.get(false)).toBeNull()
  expect(bare.tree).toEqual({}) // listing never creates anything
  await lazy.get(true)
  expect(Object.keys(bare.tree)).toEqual(["Patches"])
})

test("listPatches: the .patch files of one engine folder, sorted, nothing else, an absent engine folder is empty", async () => {
  const card = fakeCard("CARD", { Patches: { acd: { "B.patch": b(2), "a.patch": b(1), "ratings.json": b(3), ".hidden.patch": b(4), "x.txt": b(5), sub: {} }, FAT: {} } })
  const f = await cardfs.patchesOf(card.handle)
  expect(await cardfs.listPatches(f, "ACD")).toEqual(["a", "B"])
  expect(await cardfs.listPatches(f, "FAT")).toEqual([])
  expect(await cardfs.listPatches(f, "VAP")).toEqual([])
  expect(await cardfs.listPatches(await cardfs.patchesOf(fakeCard("SD", {}).handle), "ACD")).toEqual([])
})

test("readPatch returns the bytes, a missing patch is an error", async () => {
  const card = fakeCard("CARD", { Patches: { ACD: { "A.patch": b(7, 8, 9) } } })
  const f = await cardfs.patchesOf(card.handle)
  expect([...(await cardfs.readPatch(f, "ACD", "A"))]).toEqual([7, 8, 9])
  await expect(cardfs.readPatch(f, "ACD", "Nope")).rejects.toThrow("no patch named Nope")
  await expect(cardfs.readPatch(f, "FAT", "A")).rejects.toThrow("no FAT folder")
})

test("writePatch lands in <card>/Patches/<ENGINE>/<name>.patch, creating the folders, and never overwrites unasked", async () => {
  const card = fakeCard("SD", {})
  const f = await cardfs.patchesOf(card.handle)
  expect(await cardfs.writePatch(f, "ACD", "Lead", b(1, 2))).toBe("SD/Patches/ACD/Lead.patch")
  expect([...(card.tree.Patches.ACD["Lead.patch"] as Uint8Array)]).toEqual([1, 2])
  await expect(cardfs.writePatch(f, "ACD", "Lead", b(9))).rejects.toThrow("exists")
  expect([...(card.tree.Patches.ACD["Lead.patch"] as Uint8Array)]).toEqual([1, 2]) // untouched
  await cardfs.writePatch(f, "ACD", "Lead", b(9), true)
  expect([...(card.tree.Patches.ACD["Lead.patch"] as Uint8Array)]).toEqual([9])
  // an engine folder of another letter case is reused
  const c2 = fakeCard("CARD", { Patches: { acd: {} } })
  await cardfs.writePatch(await cardfs.patchesOf(c2.handle), "ACD", "X", b(1))
  expect(Object.keys(c2.tree.Patches)).toEqual(["acd"])
  expect(Object.keys(c2.tree.Patches.acd)).toEqual(["X.patch"])
})

test("a name that differs only in letter case is the same file on a card (FAT, exFAT): never replaced unasked, an overwrite keeps the one file", async () => {
  for (const foldCase of [true, false]) { // a real card folds the case, a case-sensitive disk does not: the same answers on both
    const card = fakeCard("SD", { Patches: { ACD: { "Bass.patch": b(1, 2) } } }, { perm: "granted", deny: false, foldCase })
    const f = await cardfs.patchesOf(card.handle)
    await expect(cardfs.writePatch(f, "ACD", "bass", b(9))).rejects.toThrow("exists")
    expect(Object.keys(card.tree.Patches.ACD)).toEqual(["Bass.patch"])
    expect([...(card.tree.Patches.ACD["Bass.patch"] as Uint8Array)]).toEqual([1, 2]) // untouched
    expect(await cardfs.writePatch(f, "ACD", "bass", b(9), true)).toBe("SD/Patches/ACD/Bass.patch") // the file that is there, under its own name
    expect(Object.keys(card.tree.Patches.ACD)).toEqual(["Bass.patch"])
    expect([...(card.tree.Patches.ACD["Bass.patch"] as Uint8Array)]).toEqual([9])
  }
})

test("readPatch opens what listPatches lists: a file with an upper case .PATCH ending, the exact name first", async () => {
  const card = fakeCard("CARD", { Patches: { ACD: { "LEAD.PATCH": b(4, 5), "Pad.patch": b(1), "pad.patch": b(2) } } })
  const f = await cardfs.patchesOf(card.handle)
  expect(await cardfs.listPatches(f, "ACD")).toEqual(["LEAD", "pad", "Pad"])
  expect([...(await cardfs.readPatch(f, "ACD", "LEAD"))]).toEqual([4, 5])
  expect([...(await cardfs.readPatch(f, "ACD", "Pad"))]).toEqual([1])
  expect([...(await cardfs.readPatch(f, "ACD", "pad"))]).toEqual([2])
})

test("permitted: granted passes, otherwise it asks only when told to, a refusal stays refused", async () => {
  const card = fakeCard("CARD", {}, { perm: "prompt", deny: false })
  expect(await cardfs.permitted(card.handle)).toBe(false)
  expect(await cardfs.permitted(card.handle, true)).toBe(true)
  expect(await cardfs.permitted(card.handle)).toBe(true)
  const no = fakeCard("CARD", {}, { perm: "prompt", deny: true })
  expect(await cardfs.permitted(no.handle, true)).toBe(false)
})

test("remember and recall without IndexedDB never throw", async () => {
  await cardfs.remember(fakeCard("CARD").handle, {})
  expect(await cardfs.recall({})).toBeNull()
  await cardfs.forget({})
})
