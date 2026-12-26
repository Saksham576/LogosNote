import { v4 } from "uuid";

export function generateId(): string {
    return globalThis.crypto?.randomUUID?.() ?? v4({ random: crypto.getRandomValues(new Uint8Array(16)) });
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value);
}

export function readJson(key: string): unknown {
    try {
        const raw = localStorage.getItem(key);
        return raw === null ? undefined : JSON.parse(raw);
    } catch {
        return undefined;
    }
}

export function writeJson(key: string, value: unknown): boolean {
    try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch {
        return false;
    }
}
