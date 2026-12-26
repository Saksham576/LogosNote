import type { Note } from "./notes";
import type { Settings } from "./settings";
import { embeddingSpace, generateEmbedding } from "./ai";
import { cosineSimilarity, isVector, normalize, tokenize, vectorizer } from "./vectors";

export { cosineSimilarity as cosineSim, tfidfEmbedding } from "./vectors";

export interface SearchResult {
    note: Note;
    score: number;
    highlights: string[];
}

function extractHighlights(content: string, terms: string[]): string[] {
    const highlights: string[] = [];
    for (const sentence of content.split(/[。！？.!?\n]/)) {
        const text = normalize(sentence);
        for (const term of terms) {
            const index = text.indexOf(term);
            if (index < 0) continue;
            const start = Math.max(0, index - Math.max(0, (100 - term.length) / 2));
            highlights.push(sentence.slice(start, start + 100).trim());
            break;
        }
        if (highlights.length === 2) break;
    }
    return highlights;
}

export function semanticSearch(query: string, notes: Note[], limit = 10): SearchResult[] {
    const phrase = normalize(query.trim());
    const words = [...new Set(tokenize(phrase))];
    if (!words.length || limit <= 0) return [];

    const corpus = notes.map(n => tokenize(n.content));
    const embed = vectorizer(corpus);
    const target = embed(words);
    const results: SearchResult[] = [];
    notes.forEach((note, i) => {
        const tokens = new Set(corpus[i]);
        const matches = words.filter(word => tokens.has(word)).length;
        const substring = normalize(note.content).includes(phrase);
        const title = normalize(note.title ?? "");
        const titleHit = title.includes(phrase) || words.some(word => title.includes(word));
        // Shared hash buckets alone are not evidence of a match.
        if (!matches && !substring && !titleHit) return;
        const similarity = cosineSimilarity(target, embed(corpus[i]));
        const keywords = substring ? 1 : matches / words.length;
        results.push({
            note,
            score: Math.min(1, similarity * 0.5 + keywords * 0.35 + (titleHit ? 0.15 : 0)),
            highlights: extractHighlights(note.content, [phrase, ...words]),
        });
    });
    return results.sort((a, b) => b.score - a.score).slice(0, limit);
}

export async function relevantNotes(query: string, notes: Note[], settings: Settings, limit = 5): Promise<Note[]> {
    const local = semanticSearch(query, notes, notes.length);
    const scores = new Map(local.map(({ note, score }) => [note.id, score]));
    const space = embeddingSpace(settings);
    // Before space tags, the two fixed models produced 768 and 1536 dimensions.
    // Only infer for retrieval. Rebuild untagged vectors on the next batch run.
    const legacySize = settings.aiProvider === "ollama" ? 768 : 1536;
    const candidates = space === "tfidf" ? [] : notes.filter(n => isVector(n.embedding) &&
        (n.embeddingSpace === space || (n.embeddingSpace === undefined && n.embedding.length === legacySize)));
    if (candidates.length) {
        const target = await generateEmbedding(query, settings);
        if (target) {
            for (const note of candidates) {
                if (note.embedding?.length !== target.length) continue;
                scores.set(note.id, Math.max(scores.get(note.id) ?? 0, cosineSimilarity(target, note.embedding)));
            }
        }
    }
    // Keep recent notes as context for general questions without keyword hits.
    return [...notes].sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0))
        .slice(0, Math.max(0, limit));
}

export async function generateAllEmbeddings(
    notes: Note[],
    settings: Settings,
    onProgress?: (current: number, total: number) => void
): Promise<Note[]> {
    const corpus = notes.map(n => tokenize(n.content));
    const embed = vectorizer(corpus);
    const space = embeddingSpace(settings);
    const result: Note[] = [];
    for (const [i, note] of notes.entries()) {
        if (isVector(note.embedding) && note.embeddingSpace === space &&
            (space !== "tfidf" || note.embedding.length === 128)) result.push(note);
        else {
            const embedding = await generateEmbedding(note.content, settings);
            result.push({
                ...note,
                embedding: embedding ?? embed(corpus[i]),
                embeddingSpace: embedding ? space : "tfidf",
            });
        }
        onProgress?.(i + 1, notes.length);
    }
    return result;
}
