import { auth, cleanText, completion, normalizeBaseUrl, requestJson } from "./client";
import { isRecord, readJson, writeJson } from "./storage";

export type AIProvider = "ollama" | "openai" | "none";

export interface Settings {
    locale: "zh" | "en";
    aiProvider: AIProvider;
    ollama: {
        url: string;
        model: string;
    };
    openai: {
        apiKey: string;
        model: string;
    };
}

export const SETTINGS_KEY = "logosnote_settings";

export const defaultSettings: Settings = {
    locale: "zh",
    aiProvider: "ollama",
    ollama: {
        url: "http://localhost:11434",
        model: "qwen3:0.6b",
    },
    openai: {
        apiKey: "",
        model: "gpt-4o-mini",
    },
};

export function loadSettings(): Settings {
    const raw = readJson(SETTINGS_KEY);
    const value = isRecord(raw) ? raw : {};
    const ollama = isRecord(value.ollama) ? value.ollama : {};
    const openai = isRecord(value.openai) ? value.openai : {};
    const { aiProvider } = value;
    const field = (v: unknown, fallback: string) => typeof v === "string" && v.trim() || fallback;
    let url = defaultSettings.ollama.url;
    try {
        url = normalizeBaseUrl(field(ollama.url, url));
    } catch {
        // Retain the local default for invalid stored addresses.
    }
    return {
        locale: value.locale === "en" ? "en" : "zh",
        aiProvider: aiProvider === "openai" || aiProvider === "none" ? aiProvider : "ollama",
        ollama: { url, model: field(ollama.model, defaultSettings.ollama.model) },
        openai: { apiKey: field(openai.apiKey, ""), model: field(openai.model, defaultSettings.openai.model) },
    };
}

export function saveSettings(settings: Settings): boolean {
    return writeJson(SETTINGS_KEY, settings);
}

// AI Title Generation
export async function generateTitle(
    content: string,
    settings: Settings
): Promise<string> {
    const { aiProvider } = settings;

    if (aiProvider === "none") {
        return fallbackTitle(content);
    }

    try {
        if (aiProvider === "ollama") {
            return await generateTitleWithOllama(content, settings.ollama);
        } else if (aiProvider === "openai") {
            return await generateTitleWithOpenAI(content, settings.openai);
        }
    } catch {
        return fallbackTitle(content);
    }

    return fallbackTitle(content);
}

function fallbackTitle(content: string): string {
    const firstLine = content.split("\n")[0].trim();
    return firstLine.length <= 30 ? firstLine : firstLine.slice(0, 27) + "...";
}

async function generateTitleWithOllama(
    content: string,
    config: Settings["ollama"]
): Promise<string> {
    const shortContent = content.slice(0, 50);
    const data = await requestJson(`${normalizeBaseUrl(config.url)}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            model: config.model,
            prompt: `将以下内容概括为5字标题：${shortContent}`,
            stream: false,
            options: {
                num_predict: 256,
                temperature: 0.1,
            },
        }),
    });

    const title = cleanText(data.response)
        .replace(/^(标题|概括|答案|回答)[:：]\s*/i, "")
        .replace(/^["'`【「]|["'`】」]$/g, "")
        .split("\n")[0]
        .trim()
        .slice(0, 20); // Limit to 20 chars

    // If title is too similar to content or empty, use fallback
    if (!title || title.length < 2 || content.startsWith(title)) {
        return fallbackTitle(content);
    }
    return title;
}

async function generateTitleWithOpenAI(
    content: string,
    config: Settings["openai"]
): Promise<string> {
    const data = await requestJson("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...auth(config.apiKey),
        },
        body: JSON.stringify({
            model: config.model,
            messages: [
                {
                    role: "system",
                    content:
                        "You are a helpful assistant. Generate a short title (max 20 chars) for the given note. Reply with ONLY the title, nothing else.",
                },
                { role: "user", content: content.slice(0, 4000) },
            ],
            max_tokens: 50,
        }),
    });

    return completion(data).replace(/^["']|["']$/g, "").slice(0, 20) || fallbackTitle(content);
}

export async function checkAIStatus(settings: Settings, signal?: AbortSignal): Promise<boolean> {
    if (settings.aiProvider === "none") return false;
    try {
        if (settings.aiProvider === "ollama") {
            const data = await requestJson(`${normalizeBaseUrl(settings.ollama.url)}/api/tags`, { signal }, 5000);
            return Array.isArray(data.models);
        }
        const data = await requestJson("https://api.openai.com/v1/models", {
            headers: auth(settings.openai.apiKey), signal,
        }, 5000);
        return Array.isArray(data.data);
    } catch {
        return false;
    }
}
