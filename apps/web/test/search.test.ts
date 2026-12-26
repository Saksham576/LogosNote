import { expect, it, vi } from "vitest";
import { note, offline, openai } from "./fixtures";
import { clusterNotes, simpleEmbedding, findSimilarNotes } from "@/lib/notes";
import { generateAllEmbeddings, relevantNotes, semanticSearch, cosineSim, tfidfEmbedding } from "@/lib/search";
import { tokenize } from "@/lib/vectors";
import { embeddingSpace } from "@/lib/ai";
import { defaultSettings } from "@/lib/settings";

it.each([64, 128, 768, 1536])("separates opposing %i-dimensional vectors using the last coordinate", dim => {
    const notes = [1, 1, -1, -1].map((value, i) => {
        const embedding = Array(dim).fill(0);
        embedding[dim - 1] = value;
        return note(String(i), "same text", { embedding });
    });
    const expected = [["0", "1"], ["2", "3"]];
    expect(clusterNotes(notes, 2).map(c => c.noteIds)).toEqual(expected);
    expect(clusterNotes(notes, 9).map(c => c.noteIds)).toEqual(expected);
    expect(findSimilarNotes(notes[0], notes, 1)).toEqual([notes[1]]);
});

it.each([0, -1, NaN, Infinity, 1.8])("bounds k=%s without losing records", k => {
    expect(clusterNotes([note("x"), note("y")], k).map(c => c.noteIds)).toEqual([["x", "y"]]);
});

it("uses one fallback space on mixed, absent or invalid embeddings", () => {
    const notes = [note("a", "pear", { embedding: [2] }), note("b", "desk", { embedding: [1, 0] }),
        note("c", "desk"), note("d", "pear", { embedding: [NaN] })];
    expect(clusterNotes(notes, 2).map(c => c.noteIds)).toEqual([["a", "d"], ["b", "c"]]);
    expect(findSimilarNotes(notes[2], notes, 1)).toEqual([notes[1]]);
    expect(clusterNotes([note("only")])[0].noteIds).toEqual(["only"]);
});

it("handles zero vectors and invalid dimensions without NaN", () => {
    expect(cosineSim([0], [0])).toBe(0);
    expect(cosineSim([NaN], [1])).toBe(0);
    expect(cosineSim([1], [1, 2])).toBe(0);
    expect(cosineSim([-1], [1])).toBe(-1);
    expect(cosineSim(tfidfEmbedding("café"), tfidfEmbedding("CAFÉ"))).toBeCloseTo(1);
    expect(simpleEmbedding("字".repeat(80) + "书")).not.toEqual(simpleEmbedding("字".repeat(80)));
    expect(tokenize("中英 a中文")).toEqual(["中", "英", "中英", "a", "中", "文", "中文"]);
});

it.each([["苹果", "今天去超市买苹果和牛奶"], ["メモ", "忘れないメモ"], ["노트", "내노트입니다"],
    ["café", "CAFÉ noir"], ["fé", "Café"], ["note", "NOTEbook"], ["ТЕСТ", "тест"],
    ["abc", "ＡＢＣ"], ["constructor", "constructor"], ["عربي", "عربي"]])(
    "finds %s using normalized tokens and substrings", (query, body) => {
        const target = note("a", body, { embedding: Array(768).fill(1) });
        const hits = semanticSearch(query, [note("b", "other"), target]);
        expect(hits.map(h => h.note)).toEqual([target]);
        expect(hits[0].highlights).toContain(body);
    });

it("normalizes repeated terms, includes titles and centers previews on a late match", () => {
    const text = "irrelevant! " + "a ".repeat(120) + "Needle. second needle? third needle!";
    const hits = semanticSearch("needle", [
        note("title", "no match", { title: "Needle" }), note("body", text),
        note("repeat", "needle ".repeat(35), { title: "needle" }),
    ]);
    expect(hits.map(h => h.note.id)).toEqual(["repeat", "body", "title"]);
    expect(hits[0].score).toBe(1);
    expect(hits[1].highlights).toEqual([expect.stringContaining("Needle"), "second needle"]);
    expect(hits[1].highlights[0].length).toBeLessThanOrEqual(100);
    expect(semanticSearch("  ", [note("a")])).toEqual([]);
    expect(semanticSearch("a", [note("a")], 0)).toEqual([]);
});

it.each([64, 128, 768, 1536])("ignores incompatible saved %i-dimensional vectors for local search", async dim => {
    const target = note("hit", "苹果", { embedding: Array(dim).fill(-1) });
    const notes = [...Array.from({ length: 6 }, (_, i) => note(String(i), "other")), target];
    expect(semanticSearch("苹果", notes)[0].score).toBeCloseTo(0.85);
    expect(await relevantNotes("苹果", notes, offline, 1)).toEqual([target]);
});

it("uses AI similarity only for the matching model and dimension, keeping lexical hits", async () => {
    const space = embeddingSpace(openai);
    const notes = [note("legacy", "x", { embedding: [1, 0] }), note("lex", "car"),
        note("wrong", "x", { embeddingSpace: space, embedding: [1] }),
        note("ai", "vehicle", { embeddingSpace: space, embedding: [1, 0] })];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: [{ embedding: [1, 0] }] })));
    expect(await relevantNotes("car", notes, openai, 2)).toEqual([notes[3], notes[1]]);
});

it("keeps existing vectors, reports progress and falls back after failed embedding requests", async () => {
    const progress = vi.fn();
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ embedding: [2] }] }))
        .mockRejectedValueOnce(new Error("offline"));
    vi.stubGlobal("fetch", fetch);
    const notes = [note("x", "text", { embedding: [1], embeddingSpace: embeddingSpace(openai) }),
        note("y", "legacy", { embedding: [1] }), note("z")];
    const result = await generateAllEmbeddings(notes, openai, progress);
    expect(result[0]).toBe(notes[0]);
    expect(result[1]).toMatchObject({ embedding: [2], embeddingSpace: embeddingSpace(openai) });
    expect(result[2].embeddingSpace).toBe("tfidf");
    expect(result[2].embedding).toHaveLength(128);
    expect(progress.mock.calls).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(fetch).toHaveBeenCalledTimes(2);
});

it("seeds distinct groups even when the first notes have zero vectors", () => {
    const notes = ["🎉", "...", "apple", "banana", "apple pie"].map(id => note(id));
    expect(clusterNotes(notes, 2).map(c => c.noteIds)).toEqual([["🎉", "...", "apple", "apple pie"], ["banana"]]);
    expect(clusterNotes(notes.slice(0, 2), 2).map(c => c.noteIds)).toEqual([["🎉", "..."]]);
});

it.each([defaultSettings, openai])("retrieves and rebuilds legacy $aiProvider vectors", async settings => {
    const dim = settings.aiProvider === "ollama" ? 768 : 1536;
    const embedding = Array(dim).fill(1);
    const legacy = note("old", "vehicle", { embedding });
    const other = note("other", "x", { embedding, embeddingSpace: "unrelated" });
    const request = vi.fn(async () => Response.json({ embedding, data: [{ embedding }] }));
    vi.stubGlobal("fetch", request);
    expect(await relevantNotes("car", [other, note("new"), legacy], settings, 1)).toEqual([legacy]);
    const [rebuilt] = await generateAllEmbeddings([legacy], settings);
    expect(rebuilt).toEqual({ ...legacy, embeddingSpace: embeddingSpace(settings) });
    expect(request).toHaveBeenCalledTimes(2);
});

it("keeps lexical matches for legacy local vectors without querying an unrelated model", async () => {
    const legacy = note("old", "apple", { embedding: Array(64).fill(1) });
    vi.stubGlobal("fetch", vi.fn());
    expect(await relevantNotes("apple", [note("new"), legacy], openai, 1)).toEqual([legacy]);
    expect(fetch).not.toHaveBeenCalled();
});

it("rebuilds invalid vectors and switches providers even when dimensions match", async () => {
    const space = embeddingSpace(openai);
    const notes = [note("switch", "one", { embedding: [1], embeddingSpace: embeddingSpace(defaultSettings) }),
        note("empty", "two", { embedding: [], embeddingSpace: space }),
        note("invalid", "three", { embedding: [NaN], embeddingSpace: space })];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: [{ embedding: [3] }] })));
    const result = await generateAllEmbeddings(notes, openai);
    expect(result).toEqual(notes.map(n => ({ ...n, embedding: [3], embeddingSpace: space })));
    expect(fetch).toHaveBeenCalledTimes(3);
});

it("retries TF-IDF after connectivity returns and respects the offline target", async () => {
    const request = vi.fn().mockRejectedValueOnce(Error("offline"))
        .mockResolvedValueOnce(Response.json({ embedding: [2, 1] }));
    vi.stubGlobal("fetch", request);
    const fallback = await generateAllEmbeddings([note("a")], defaultSettings);
    expect(fallback[0].embeddingSpace).toBe("tfidf");
    expect((await generateAllEmbeddings(fallback, offline))[0]).toBe(fallback[0]);
    const online = await generateAllEmbeddings(fallback, defaultSettings);
    expect(online[0]).toMatchObject({ embeddingSpace: embeddingSpace(defaultSettings), embedding: [2, 1] });
    expect(await generateAllEmbeddings(online, offline)).toEqual(fallback);
    expect(request).toHaveBeenCalledTimes(2);
});
