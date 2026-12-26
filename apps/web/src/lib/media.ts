export const imageTypes = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/bmp", "image/heic"];
const audioTypes = ["audio/webm", "audio/mp4", "audio/mpeg", "audio/ogg", "audio/wav", "audio/aac"];

export function sanitizeMediaUrl(url: unknown, type: string): string | undefined {
    if (typeof url !== "string") return;
    const allowed = type === "image" ? imageTypes : type === "voice" ? audioTypes : [];
    const comma = url.indexOf(",");
    if (!allowed.some(mime => url.slice(0, comma) === `data:${mime};base64`)) return;
    const data = url.slice(comma + 1);
    if (data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(data)) return url;
}

// Limit new captures before Base64 expansion. Existing media remains readable.
export const MAX_MEDIA_BYTES = 1024 * 1024;
export class MediaTooLargeError extends Error {}

export function readMedia(blob: Blob, type: "image" | "voice"): Promise<string> {
    if (blob.size > MAX_MEDIA_BYTES) return Promise.reject(new MediaTooLargeError());
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reader.onabort = () => reject(new Error("Media read failed"));
        reader.onload = () => {
            const url = sanitizeMediaUrl(reader.result, type);
            if (url) resolve(url);
            else reject(new Error("Unsupported media"));
        };
        reader.readAsDataURL(blob);
    });
}
