import { isRecord, readJson, writeJson } from "./storage";
import { sanitizeMediaUrl } from "./media";
import { cosineSimilarity, isVector, tokenize, vectorizer } from "./vectors";
export { simpleEmbedding, cosineSimilarity } from "./vectors";

export interface Note {
    id: string;
    content: string;
    title: string | null;
    createdAt: string;
    type: "text" | "voice" | "image";
    imageUrl?: string;
    embedding?: number[];
    embeddingSpace?: string;
    clusterId?: string;
}

export interface Cluster {
    id: string;
    name: string;
    noteIds: string[];
}

// Storage keys
export const NOTES_KEY = "logosnote_notes";
export const CLUSTERS_KEY = "logosnote_clusters";

export function parseNote(value: unknown): Note | null {
    if (!isRecord(value)) return null;
    const { id, content, title, createdAt, type, embedding, embeddingSpace, clusterId } = value;
    if (typeof id !== "string" || !id.trim() || typeof content !== "string" ||
        typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt)) ||
        (type !== "text" && type !== "image" && type !== "voice")) return null;
    const note: Note = { id, content, type, createdAt, title: typeof title === "string" ? title : null };
    const url = sanitizeMediaUrl(value.imageUrl, type);
    if (url) note.imageUrl = url;
    if (isVector(embedding)) {
        note.embedding = embedding;
        if (typeof embeddingSpace === "string") note.embeddingSpace = embeddingSpace;
    }
    if (typeof clusterId === "string") note.clusterId = clusterId;
    return note;
}

// Imports must be lossless. Unlike startup recovery, reject a record that would
// require discarding or replacing any optional field.
export function validateNote(value: unknown): Note | null {
    const note = parseNote(value);
    if (!note || !isRecord(value) || value.imageUrl !== note.imageUrl ||
        value.embedding !== note.embedding || value.title !== note.title ||
        value.clusterId !== note.clusterId || value.embeddingSpace !== note.embeddingSpace) return null;
    return note;
}

export function isCluster(value: unknown): value is Cluster {
    return isRecord(value) && typeof value.id === "string" && !!value.id &&
        typeof value.name === "string" && Array.isArray(value.noteIds) &&
        value.noteIds.every(id => typeof id === "string");
}

function parseNotes(raw: unknown[]): Note[] {
    const notes = new Map<string, Note>();
    for (const value of raw) {
        const note = parseNote(value);
        if (note && !notes.has(note.id)) notes.set(note.id, note);
    }
    return [...notes.values()];
}

type NotesSnapshot =
    | { status: "ok"; notes: Note[] }
    | { status: "unavailable"; notes: Note[] }
    | { status: "corrupt"; notes: Note[]; raw: string };

export function readNotes(): NotesSnapshot {
    let raw: string | null;
    try {
        raw = localStorage.getItem(NOTES_KEY);
    } catch {
        return { status: "unavailable", notes: [] };
    }
    if (raw === null) return { status: "ok", notes: [] };
    let data: unknown;
    try {
        data = JSON.parse(raw);
    } catch {
        return { status: "corrupt", notes: [], raw };
    }
    return Array.isArray(data) ? { status: "ok", notes: parseNotes(data) } :
        { status: "corrupt", notes: [], raw };
}

export function loadNotes(): Note[] {
    return readNotes().notes;
}

export function saveNotes(notes: Note[]): boolean {
    return writeJson(NOTES_KEY, notes);
}

export function resetCorruptNotes(expected: string): boolean {
    const latest = readNotes();
    return latest.status === "corrupt" && latest.raw === expected && saveNotes([]);
}

// Re-read before each mutation, including deferred AI callbacks and other tabs.
// A failed read must never turn into a successful write of an empty snapshot.
export function updateNotes(change: (current: Note[]) => Note[]): Note[] | null {
    try {
        const snapshot = readNotes();
        if (snapshot.status !== "ok") return null;
        const current = snapshot.notes;
        const next = change(current);
        return next === current || saveNotes(next) ? next : null;
    } catch {
        return null;
    }
}

export function loadClusters(): Cluster[] {
    const raw = readJson(CLUSTERS_KEY);
    return Array.isArray(raw) ? raw.filter(isCluster) : [];
}

export function saveClusters(clusters: Cluster[]): boolean {
    return writeJson(CLUSTERS_KEY, clusters);
}

function comparableVectors(notes: Note[]): number[][] {
    const first = notes[0];
    if (notes.every(n => isVector(n.embedding) && n.embedding.length === first.embedding?.length &&
        n.embeddingSpace === first.embeddingSpace)) return notes.map(n => n.embedding!);
    const corpus = notes.map(n => tokenize(n.content));
    return corpus.map(vectorizer(corpus));
}

// K-means clustering - works with 2+ notes
export function clusterNotes(notes: Note[], k: number = 3): Cluster[] {
    // Need at least 2 notes to cluster
    if (notes.length < 2) {
        return [
            {
                id: "default",
                name: "所有笔记",
                noteIds: notes.map((n) => n.id),
            },
        ];
    }

    const actualK = Math.max(1, Math.min(Number.isFinite(k) ? Math.floor(k) : 1, notes.length));
    const embeddings = comparableVectors(notes);
    const assignments = new Array<number>(notes.length).fill(-1);

    // Farthest-first seeding avoids choosing several near-identical notes.
    // Zero vectors have no direction and even their self-similarity is zero.
    // Exclude them from seeding, but still assign every note below.
    const nearest = embeddings.map(vector => vector.some(v => v !== 0) ? -Infinity : 1);
    const first = Math.max(0, nearest.indexOf(-Infinity));
    const centroids = [embeddings[first]];
    nearest[first] = 1;
    while (centroids.length < actualK) {
        const last = centroids[centroids.length - 1];
        let farthest = 0;
        embeddings.forEach((vector, i) => {
            nearest[i] = Math.max(nearest[i], cosineSimilarity(vector, last));
            if (nearest[i] < nearest[farthest]) farthest = i;
        });
        if (nearest[farthest] >= 1 - 1e-12) break;
        centroids.push(embeddings[farthest]);
        nearest[farthest] = 1;
    }

    // Iterate
    for (let iter = 0; iter < 10; iter++) {
        let changed = false;
        for (let i = 0; i < embeddings.length; i++) {
            let maxSim = -Infinity;
            let bestCluster = 0;
            for (let c = 0; c < centroids.length; c++) {
                const sim = cosineSimilarity(embeddings[i], centroids[c]);
                if (sim > maxSim) {
                    maxSim = sim;
                    bestCluster = c;
                }
            }
            if (assignments[i] !== bestCluster) changed = true;
            assignments[i] = bestCluster;
        }

        if (!changed) break;

        // Update centroids
        for (let c = 0; c < centroids.length; c++) {
            const clusterEmbeddings = embeddings.filter((_, i) => assignments[i] === c);
            if (clusterEmbeddings.length > 0) {
                centroids[c] = new Array(embeddings[0].length).fill(0);
                clusterEmbeddings.forEach((e) => {
                    e.forEach((v, j) => (centroids[c][j] += v));
                });
                centroids[c] = centroids[c].map((v) => v / clusterEmbeddings.length);
            }
        }
    }

    // Create clusters
    const clusters: Cluster[] = [];
    for (let c = 0; c < centroids.length; c++) {
        const noteIds = notes
            .filter((_, i) => assignments[i] === c)
            .map((n) => n.id);
        if (noteIds.length > 0) {
            // Generate cluster name from first note
            const firstNote = notes.find((n) => n.id === noteIds[0]);
            clusters.push({
                id: `cluster-${c}`,
                name: firstNote?.title || `分组 ${c + 1}`,
                noteIds,
            });
        }
    }

    return clusters;
}

// Find similar notes
export function findSimilarNotes(
    targetNote: Note,
    allNotes: Note[],
    limit: number = 5
): Note[] {
    const candidates = allNotes.filter(n => n.id !== targetNote.id);
    const [target, ...vectors] = comparableVectors([targetNote, ...candidates]);
    return candidates
        .map((note, i) => ({ note, similarity: cosineSimilarity(target, vectors[i]) }))
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, Math.max(0, limit))
        .map(item => item.note);
}
