import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import { type Note, type Cluster, isCluster, parseNote, validateNote } from "./notes";
import { generateId, isRecord } from "./storage";

let ydoc: Y.Doc | undefined;
let persistence: IndexeddbPersistence | undefined;
let lastSync: Date | null = null;

export function initSync(): Y.Doc {
    if (ydoc) return ydoc;
    ydoc = new Y.Doc();
    if (typeof indexedDB !== "undefined") {
        persistence = new IndexeddbPersistence("logosnote-crdt", ydoc);
        persistence.on("synced", () => { lastSync = new Date(); });
    }
    return ydoc;
}

// Callers needing a complete local snapshot should await IndexedDB hydration.
export async function whenSynced(): Promise<Y.Doc> {
    const doc = initSync();
    await persistence?.whenSynced;
    return doc;
}

export async function closeSync(): Promise<void> {
    await persistence?.destroy();
    ydoc?.destroy();
    ydoc = persistence = undefined;
    lastSync = null;
}

// Keep existing Y.Array documents readable. Resolve concurrent duplicate IDs
// in replicated array order, removing all versions on the next local edit.
function unique<T extends { id: string }>(items: T[]): T[] {
    return [...new Map(items.map(item => [item.id, item])).values()];
}

export function getCRDTNotes(): Note[] {
    return unique(initSync().getArray("notes").toArray().map(parseNote).filter(note => note !== null));
}

function replaceNote(id: string, note?: Note, prepend = false) {
    const doc = initSync();
    const notes = doc.getArray("notes");
    doc.transact(() => {
        let index = 0;
        const values = notes.toArray();
        for (let i = values.length - 1; i >= 0; i--) {
            const item = values[i];
            if (isRecord(item) && item.id === id) {
                index = i;
                notes.delete(i);
            }
        }
        if (note) notes.insert(prepend ? 0 : index, [note]);
    });
}

export function addCRDTNote(note: Note): void {
    replaceNote(note.id, note, true);
}

export function updateCRDTNote(id: string, updates: Partial<Note>): void {
    const note = getCRDTNotes().find(n => n.id === id);
    if (note) replaceNote(id, { ...note, ...updates, id });
}

export function deleteCRDTNote(id: string): void {
    replaceNote(id);
}

export function getCRDTClusters(): Cluster[] {
    return unique(initSync().getArray("clusters").toArray().filter(isCluster));
}

export function setCRDTClusters(clusters: Cluster[]): void {
    const doc = initSync();
    const array = doc.getArray<Cluster>("clusters");
    doc.transact(() => {
        array.delete(0, array.length);
        array.push(unique(clusters));
    });
}

export function onCRDTChange(callback: () => void): () => void {
    const doc = initSync();
    const handler = () => callback();
    doc.on("update", handler);
    return () => doc.off("update", handler);
}

export function getSyncStatus() {
    return { synced: persistence?.synced ?? false, lastSync };
}

export function exportState(): Uint8Array {
    return Y.encodeStateAsUpdate(initSync());
}

export function importState(update: Uint8Array): boolean {
    const draft = new Y.Doc();
    try {
        const notes = draft.getArray<Note>("notes");
        const clusters = draft.getArray<Cluster>("clusters");
        Y.applyUpdate(draft, exportState());
        Y.applyUpdate(draft, update);
        // Yjs shares a root name across types. Keyed writes are invisible to
        // Y.Array.toArray(), and pending structs cannot yet be validated.
        if (notes._map.size || clusters._map.size || draft.store.pendingStructs) return false;
        if (draft.share.size !== 2 || !clusters.toArray().every(isCluster) ||
            !notes.toArray().every(validateNote)) return false;
        Y.applyUpdate(initSync(), update);
        return true;
    } catch {
        return false;
    } finally {
        draft.destroy();
    }
}

let sessionId: string | undefined;
export function getDeviceId(): string {
    if (typeof window === "undefined") return "server";
    const key = "logosnote_device_id";
    try {
        const stored = localStorage.getItem(key);
        if (stored) return stored;
        sessionId ??= generateId();
        localStorage.setItem(key, sessionId);
    } catch {
        sessionId ??= generateId();
    }
    return sessionId;
}
