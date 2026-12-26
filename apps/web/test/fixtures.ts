import type { Note } from "@/lib/notes";
import { defaultSettings, type Settings } from "@/lib/settings";

export function note(id: string, content = id, extra: Partial<Note> = {}): Note {
    return { id, content, title: null, type: "text", createdAt: "2025-04-01T00:00:00Z", ...extra };
}

export const offline: Settings = { ...defaultSettings, aiProvider: "none" };
export const openai: Settings = {
    ...defaultSettings, aiProvider: "openai", openai: { model: "model", apiKey: "test-key" },
};
