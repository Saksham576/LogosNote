import { expect, it, vi } from "vitest";
import { CLUSTERS_KEY, NOTES_KEY, loadClusters, loadNotes, saveNotes, saveClusters, updateNotes } from "@/lib/notes";
import { defaultSettings, loadSettings, SETTINGS_KEY, saveSettings } from "@/lib/settings";
import { generateId } from "@/lib/storage";
import { sanitizeMediaUrl } from "@/lib/media";
import { getTranslations } from "@/lib/i18n";
import { importNotes, exportNotes } from "@/lib/backup";
import { note, openai } from "./fixtures";

it.each(["null", "{}", "false", "123", "{", '"wrong"'])("handles invalid stored data %s", raw => {
    for (const key of [NOTES_KEY, CLUSTERS_KEY, SETTINGS_KEY]) localStorage.setItem(key, raw);
    expect(loadNotes()).toEqual([]);
    expect(loadClusters()).toEqual([]);
    expect(loadSettings()).toEqual(defaultSettings);
    expect(updateNotes(() => [note("new")])).toBeNull();
    expect(localStorage.getItem(NOTES_KEY)).toBe(raw);
});

it("recovers valid records without trusting malformed fields", () => {
    localStorage.setItem(NOTES_KEY, JSON.stringify([
        null, {}, note("a"), note("a", "duplicate"), note("bad", "text", { createdAt: "bad" }),
        { ...note("b"), title: [], embedding: ["x"], imageUrl: "javascript:x" },
        { ...note("c"), content: {} }, { ...note("d"), type: "other" },
    ]));
    expect(loadNotes()).toEqual([note("a"), note("b")]);
    const cluster = { id: "g", name: "group", noteIds: ["a"] };
    localStorage.setItem(CLUSTERS_KEY, JSON.stringify([null, { ...cluster, noteIds: [1] }, cluster]));
    expect(loadClusters()).toEqual([cluster]);
});

it("merges nested defaults and validates locale, model, URL and provider", () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        ollama: { url: "http://server:11434/path///" }, openai: null, locale: "ja", aiProvider: 42,
    }));
    expect(loadSettings()).toEqual({
        ...defaultSettings, ollama: { ...defaultSettings.ollama, url: "http://server:11434/path" },
    });
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ollama: { url: "file:///tmp", model: 2 } }));
    expect(loadSettings()).toEqual(defaultSettings);
    expect(getTranslations("constructor" as "zh")).toBe(getTranslations("zh"));
    expect(saveSettings(openai)).toBe(true);
    expect(loadSettings()).toEqual(openai);
});

it("does not write after a failed read", () => {
    saveNotes([note("old")]);
    const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("", "SecurityError"); });
    expect(loadNotes()).toEqual([]);
    expect(loadClusters()).toEqual([]);
    expect(loadSettings()).toEqual(defaultSettings);
    expect(updateNotes(() => [])).toBeNull();
    read.mockRestore();
    expect(loadNotes()).toEqual([note("old")]);
});

it.each(["QuotaExceededError", "SecurityError"])("reports %s for each save path", name => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("", name); });
    expect(saveClusters([])).toBe(false);
    expect(saveNotes([])).toBe(false);
    expect(saveSettings(defaultSettings)).toBe(false);
    expect(updateNotes(() => [note("x")])).toBeNull();
});

it("generates IDs without randomUUID on HTTP", () => {
    vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => bytes.fill(1) });
    expect(generateId()).toBe("01010101-0101-4101-8101-010101010101");
});

it.each(["javascript:alert(1)", "https://tracker.test/", "blob:x", "data:image/svg+xml;base64,YQ==",
    "data:image/png;base64,???=", "data:audio/webm;base64,YQ==", "data:image/jpeg;base64,"])(
    "excludes unsafe or mismatched image %s", url => {
        expect(sanitizeMediaUrl(url, "image")).toBeUndefined();
    });

it("round trips versioned backups with media, vectors and Unicode but no credentials", () => {
    const notes = [
        note("a", "橘子", { embedding: [1, 2], embeddingSpace: "space", clusterId: "g" }),
        note("b", "image", { type: "image", imageUrl: "data:image/png;base64,YQ==" }),
        note("c", "voice", { type: "voice", imageUrl: "data:audio/mp4;base64,YQ==" }),
    ];
    saveSettings(openai);
    const json = exportNotes(notes);
    expect(json).not.toContain("test-key");
    expect(importNotes(json)).toEqual(notes);
    expect(saveNotes(notes)).toBe(true);
    expect(loadNotes()).toEqual(notes);
});

it.each([{}, { schemaVersion: 2, notes: [] }, { schemaVersion: 1, notes: null },
    { schemaVersion: 1, notes: [null] }, { schemaVersion: 1, notes: [note("d"), note("d")] },
    { schemaVersion: 1, notes: [note("x", "", { type: "image", imageUrl: "javascript:x" })] },
])("rejects bad backup %# as a whole", data => {
    expect(() => importNotes(JSON.stringify(data))).toThrow();
});

it.each(["avif", "bmp", "heic"])("preserves legacy %s data URLs on the next write", ext => {
    const image = note("photo", "image", { type: "image", imageUrl: `data:image/${ext};base64,YQ==` });
    saveNotes([image]);
    expect(loadNotes()).toEqual([image]);
    updateNotes(current => [note("new"), ...current]);
    expect(loadNotes()).toEqual([note("new"), image]);
});
