// AI features: embedding, RAG, image description

import type { Settings } from "./settings";
import type { Note } from "./notes";

import { auth, cleanText, completion, normalizeBaseUrl, requestJson } from "./client";
import { isVector } from "./vectors";
import { sanitizeMediaUrl } from "./media";

export function embeddingSpace(settings: Settings): string {
    if (settings.aiProvider === "none") return "tfidf";
    return settings.aiProvider === "openai" ? "openai:text-embedding-3-small" : "ollama:nomic-embed-text";
}
export async function generateEmbedding(
    text: string,
    settings: Settings
): Promise<number[] | null> {
    if (settings.aiProvider === "none") return null;

    try {
        if (settings.aiProvider === "ollama") {
            const data = await requestJson(`${normalizeBaseUrl(settings.ollama.url)}/api/embeddings`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    model: "nomic-embed-text",
                    prompt: text,
                }),
            });
            return isVector(data.embedding) ? data.embedding : null;
        } else if (settings.aiProvider === "openai") {
            if (!settings.openai.apiKey) return null;
            const data = await requestJson("https://api.openai.com/v1/embeddings", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...auth(settings.openai.apiKey),
                },
                body: JSON.stringify({
                    model: "text-embedding-3-small",
                    input: text,
                }),
            });
            const vector = Array.isArray(data.data) && data.data[0]?.embedding;
            return isVector(vector) ? vector : null;
        }
    } catch {
        return null;
    }
    return null;
}

// RAG: Answer question based on notes
export async function askMyBrain(
    question: string,
    relevantNotes: Note[],
    settings: Settings
): Promise<string> {
    if (settings.aiProvider === "none" || relevantNotes.length === 0) {
        return "请先启用 AI 功能并添加一些笔记。";
    }

    const context = relevantNotes
        .map((n) => `[${n.title || "无标题"}]\n${n.content}`)
        .join("\n\n---\n\n").slice(0, 12000);

    const prompt = `你是一个个人知识库助手。基于以下笔记内容回答用户的问题。如果笔记中没有相关信息，请说明。

## 笔记内容
${context}

## 用户问题
${question.slice(0, 2000)}

## 回答`;

    try {
        if (settings.aiProvider === "ollama") {
            const data = await requestJson(`${normalizeBaseUrl(settings.ollama.url)}/api/generate`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    model: settings.ollama.model,
                    prompt,
                    stream: false,
                }),
            });
            return cleanText(data.response) || "无法生成回答。";
        } else if (settings.aiProvider === "openai") {
            if (!settings.openai.apiKey) throw new Error("No API key");
            const data = await requestJson("https://api.openai.com/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...auth(settings.openai.apiKey),
                },
                body: JSON.stringify({
                    model: settings.openai.model,
                    messages: [
                        { role: "system", content: "你是一个个人知识库助手。" },
                        { role: "user", content: prompt },
                    ],
                    max_tokens: 1000,
                }),
            });
            return completion(data) || "无法生成回答。";
        }
    } catch {
        return "AI 服务暂时不可用，请稍后再试。";
    }
    return "无法生成回答。";
}

// Describe image using AI
export async function describeImage(
    imageBase64: string,
    settings: Settings
): Promise<string> {
    const url = sanitizeMediaUrl(imageBase64.startsWith("data:") ? imageBase64 :
        `data:image/jpeg;base64,${imageBase64}`, "image");
    if (!url || settings.aiProvider === "none") return "[图片]";

    try {
        if (settings.aiProvider === "ollama") {
            // Ollama with llava for image description
            const data = await requestJson(`${normalizeBaseUrl(settings.ollama.url)}/api/generate`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    model: "llava",
                    prompt: "详细描述这张图片的内容，用中文回答。",
                    images: [url.split(",")[1]],
                    stream: false,
                }),
            });
            return cleanText(data.response) || "[图片]";
        } else if (settings.aiProvider === "openai") {
            if (!settings.openai.apiKey) return "[图片]";
            const data = await requestJson("https://api.openai.com/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...auth(settings.openai.apiKey),
                },
                body: JSON.stringify({
                    model: "gpt-4o-mini",
                    messages: [
                        {
                            role: "user",
                            content: [
                                { type: "text", text: "详细描述这张图片的内容，用中文回答。" },
                                { type: "image_url", image_url: { url } },
                            ],
                        },
                    ],
                    max_tokens: 500,
                }),
            });
            return completion(data) || "[图片]";
        }
    } catch {
        return "[图片]";
    }
    return "[图片]";
}

// Transcribe audio using Whisper (OpenAI) or local
export async function transcribeAudio(
    audioBlob: Blob,
    settings: Settings
): Promise<string> {
    if (settings.aiProvider !== "openai" || !settings.openai.apiKey) {
        return "";
    }

    try {
        const formData = new FormData();
        const extension = audioBlob.type.split(";")[0].split("/")[1] || "webm";
        formData.append("file", audioBlob, `audio.${extension}`);
        formData.append("model", "whisper-1");
        formData.append("language", settings.locale);

        const data = await requestJson("https://api.openai.com/v1/audio/transcriptions", {
            method: "POST",
            headers: {
                ...auth(settings.openai.apiKey),
            },
            body: formData,
        });

        return cleanText(data.text);
    } catch {
        return "";
    }
}
