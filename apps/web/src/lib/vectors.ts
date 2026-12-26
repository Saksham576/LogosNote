export function isVector(value: unknown): value is number[] {
    return Array.isArray(value) && value.length > 0 && value.every(Number.isFinite);
}

export function normalize(text: string): string {
    return text.normalize("NFKC").toLowerCase();
}

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]/u;

export function tokenize(text: string): string[] {
    const tokens: string[] = [];
    let word = "", previous = "";
    for (const char of normalize(text)) {
        if (cjk.test(char)) {
            if (word) tokens.push(word);
            word = "";
            tokens.push(char);
            if (previous) tokens.push(previous + char);
            previous = char;
        } else {
            previous = "";
            if (/[\p{L}\p{N}\p{M}]/u.test(char)) word += char;
            else if (word) {
                tokens.push(word);
                word = "";
            }
        }
    }
    if (word) tokens.push(word);
    return tokens;
}

// Build document frequencies once per corpus, shared by notes and queries.
export function vectorizer(documents: string[][], dimensions = 128) {
    const counts = new Map<string, number>();
    for (const words of documents) {
        for (const word of new Set(words)) counts.set(word, (counts.get(word) ?? 0) + 1);
    }
    return (words: string[]) => {
        const tf = new Map<string, number>();
        let max = 1;
        for (const word of words) {
            const count = (tf.get(word) ?? 0) + 1;
            max = Math.max(max, count);
            tf.set(word, count);
        }
        const vector = new Array<number>(dimensions).fill(0);
        for (const [word, count] of tf) {
            let hash = 0;
            for (let i = 0; i < word.length; i++) hash = (31 * hash + word.charCodeAt(i)) | 0;
            const idf = Math.log((documents.length + 1) / ((counts.get(word) ?? 0) + 1)) + 1;
            vector[Math.abs(hash) % dimensions] += (0.5 + 0.5 * count / max) * idf;
        }
        const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
        return vector.map(v => v / norm);
    };
}

export function tfidfEmbedding(text: string, allTexts: string[] = []): number[] {
    return vectorizer(allTexts.map(tokenize))(tokenize(text));
}

export function simpleEmbedding(text: string): number[] {
    return vectorizer([], 64)(tokenize(text));
}

export function cosineSimilarity(a: number[], b: number[]): number {
    if (a.length !== b.length) return 0;
    let dot = 0, normA = 0, normB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }
    const score = dot / (Math.sqrt(normA) * Math.sqrt(normB));
    return Number.isFinite(score) ? Math.max(-1, Math.min(1, score)) : 0;
}
