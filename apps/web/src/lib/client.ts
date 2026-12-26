import { isRecord } from "./storage";

export function normalizeBaseUrl(value: string): string {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
        url.search || url.hash) throw new Error("Invalid Ollama URL");
    return url.href.replace(/\/+$/, "");
}

export function cleanText(value: unknown): string {
    return typeof value === "string"
        ? value.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "").trim()
        : "";
}

export function completion(data: Record<string, unknown>): string {
    const choice = Array.isArray(data.choices) && data.choices[0];
    return cleanText(choice?.message?.content);
}

export function auth(apiKey: string) {
    if (!apiKey.trim()) throw new Error("Missing API key");
    return { Authorization: `Bearer ${apiKey.trim()}` };
}

// Keep the deadline active while reading the body, not just the headers.
export async function requestJson(url: string, options: RequestInit = {}, timeout = 30000) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, timeout);
    if (options.signal?.aborted) abort();
    options.signal?.addEventListener("abort", abort);
    try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        if (!response.ok) throw new Error(`AI request failed (${response.status})`);
        const data: unknown = await response.json();
        if (!isRecord(data)) throw new Error("Invalid AI response");
        return data;
    } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", abort);
    }
}
