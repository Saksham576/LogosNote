import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { clearDocument } from "y-indexeddb";
import {
    addCRDTNote, closeSync, deleteCRDTNote, exportState, getCRDTClusters, getCRDTNotes,
    getDeviceId, getSyncStatus, importState, initSync, onCRDTChange, setCRDTClusters,
    updateCRDTNote, whenSynced,
} from "@/lib/sync";
import { note } from "./fixtures";

afterEach(async () => {
    await closeSync();
    await clearDocument("logosnote-crdt");
});

it("waits for IndexedDB, records the actual hydration time and restores after reopen", async () => {
    expect(getSyncStatus()).toEqual({ synced: false, lastSync: null });
    const doc = initSync();
    expect(await whenSynced()).toBe(doc);
    const { synced, lastSync } = getSyncStatus();
    expect(synced).toBe(true);
    expect(lastSync).toBeInstanceOf(Date);
    expect(getSyncStatus().lastSync).toBe(lastSync);
    addCRDTNote(note("persist"));
    await closeSync();
    await whenSynced();
    expect(getCRDTNotes()).toEqual([note("persist")]);
});

it("notifies only once for replacement and includes cluster changes", async () => {
    await whenSynced();
    const observe = vi.fn();
    const off = onCRDTChange(observe);
    addCRDTNote(note("a"));
    updateCRDTNote("a", { id: "changed", content: "edited" });
    expect(getCRDTNotes()).toEqual([note("a", "edited")]);
    expect(observe).toHaveBeenCalledTimes(2);
    const cluster = { id: "g", name: "group", noteIds: ["a"] };
    setCRDTClusters([cluster, cluster]);
    setCRDTClusters([cluster]);
    expect(getCRDTClusters()).toEqual([cluster]);
    expect(observe).toHaveBeenCalledTimes(4);
    off();
    deleteCRDTNote("a");
    updateCRDTNote("a", { content: "gone" });
    expect(getCRDTNotes()).toEqual([]);
    expect(observe).toHaveBeenCalledTimes(4);
});

it("merges concurrent replacements without exposing duplicates or resurrecting on subsequent edits", async () => {
    await whenSynced();
    addCRDTNote(note("a"));
    const remote = new Y.Doc();
    Y.applyUpdate(remote, exportState());
    const notes = remote.getArray("notes");
    notes.delete(0);
    notes.push([note("a", "remote")]);
    updateCRDTNote("a", { content: "local" });
    expect(importState(Y.encodeStateAsUpdate(remote))).toBe(true);
    expect(getCRDTNotes()).toHaveLength(1);
    updateCRDTNote("a", { content: "resolved" });
    expect(getCRDTNotes()).toEqual([note("a", "resolved")]);
    deleteCRDTNote("a");
    expect(getCRDTNotes()).toEqual([]);
    remote.destroy();
});

it("rejects invalid bytes and malformed records before modifying the live document", async () => {
    await whenSynced();
    addCRDTNote(note("safe"));
    const remote = new Y.Doc();
    remote.getArray("notes").push([{ id: 1 }]);
    expect(importState(Y.encodeStateAsUpdate(remote))).toBe(false);
    expect(importState(new Uint8Array([7]))).toBe(false);
    expect(getCRDTNotes()).toEqual([note("safe")]);
    remote.destroy();
});

it("retains a device ID with restricted storage and without randomUUID", () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw Error(); });
    const id = getDeviceId();
    expect(getDeviceId()).toBe(id);
    get.mockRestore();
    expect(getDeviceId()).toBe(id);
    expect(localStorage.getItem("logosnote_device_id")).toBe(id);
    expect(getDeviceId()).toBe(id);
});

it.each(["notes", "clusters"])("rejects map writes to the %s array without merging other changes", async key => {
    await whenSynced();
    addCRDTNote(note("safe"));
    const before = exportState();
    const remote = new Y.Doc();
    remote.getMap(key).set("hidden", { value: true });
    if (key === "clusters") remote.getArray("notes").push([note("new")]);
    expect(importState(Y.encodeStateAsUpdate(remote))).toBe(false);
    expect(exportState()).toEqual(before);
    remote.destroy();
});

it("filters malformed records after hydration without shifting the indexes used for edits", async () => {
    const doc = await whenSynced();
    const group = { id: "g", name: "group", noteIds: ["kept"] };
    doc.getArray("notes").push([null, "broken", note("kept"), {}, 42, note("edit"), null]);
    doc.getArray("clusters").push([false, null, group, []]);
    await closeSync();
    await whenSynced();
    expect(getCRDTNotes()).toEqual([note("kept"), note("edit")]);
    expect(getCRDTClusters()).toEqual([group]);
    updateCRDTNote("edit", { content: "updated" });
    expect(getCRDTNotes()).toEqual([note("kept"), note("edit", "updated")]);
    deleteCRDTNote("edit");
    addCRDTNote(note("new"));
    expect(getCRDTNotes()).toEqual([note("new"), note("kept")]);
});
