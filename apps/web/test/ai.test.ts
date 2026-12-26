import { beforeEach, expect, it, vi } from "vitest";
import { askMyBrain, describeImage, generateEmbedding, transcribeAudio } from "@/lib/ai";
import { defaultSettings as ollama, generateTitle, checkAIStatus } from "@/lib/settings";
import { normalizeBaseUrl, requestJson } from "@/lib/client";
import { note, openai, offline } from "./fixtures";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
});
function respond(data: unknown, status = 200) {
    fetchMock.mockResolvedValueOnce(Response.json(data, { status }));
}
const completion = (content: string) => ({ choices: [{ message: { content } }] });
const body = () => JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body));
const png = "data:image/png;base64,YQ==";
const audio = new Blob(["sound"], { type: "audio/mp4" });
const notes = [note("n", "body", { title: "title" })];

it.each(["javascript:bad", "data:text/plain,test", "ftp://host", "https://user:pass@host", "https://host/?a=b", "http://host#frag"])(
    "rejects invalid base URL %s", value => expect(() => normalizeBaseUrl(value)).toThrow());

it("validates status responses and joins base paths", async () => {
    respond({ models: [] });
    expect(await checkAIStatus({ ...ollama, ollama: { model: "test", url: " http://lan:11434/prefix/// " } })).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe("http://lan:11434/prefix/api/tags");
    respond({ error: "not authenticated" });
    expect(await checkAIStatus(openai)).toBe(false);
    respond({ data: [] });
    expect(await checkAIStatus(openai)).toBe(true);
    expect(fetchMock).toHaveBeenLastCalledWith("https://api.openai.com/v1/models",
        expect.objectContaining({ headers: { Authorization: "Bearer test-key" } }));
});

it("does not send requests for inactive providers or blank keys", async () => {
    for (const s of [offline, { ...openai, openai: { model: "", apiKey: "   " } }]) {
        expect(await checkAIStatus(s)).toBe(false);
        expect(await generateTitle("first\nsecond", s)).toBe("first");
        expect(await generateEmbedding("x", s)).toBeNull();
        expect(await describeImage(png, s)).toBe("[图片]");
        expect(await transcribeAudio(audio, s)).toBe("");
        expect(await askMyBrain("q", notes, s)).toContain("AI");
    }
    expect(fetchMock).not.toHaveBeenCalled();
});

it("aborts a stalled request and clears its deadline", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce((_, init) => new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    const result = generateTitle("x".repeat(40), ollama);
    await vi.advanceTimersByTimeAsync(30000);
    expect(await result).toBe("x".repeat(27) + "...");
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
});

it("keeps the deadline active for a slow body", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(async (_, init) => ({
        ok: true,
        json: () => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    } as Response));
    const result = checkAIStatus(ollama);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
});

it("forwards cancellation and rejects non-object responses", async () => {
    const controller = new AbortController();
    controller.abort();
    respond(null);
    await expect(requestJson("/test", { signal: controller.signal })).rejects.toThrow(/Invalid/);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
});

it.each([401, 429, 500])("falls back safely on HTTP %i", async status => {
    for (let i = 0; i < 5; i++) respond({ response: "bad" }, status);
    expect(await generateTitle("original", openai)).toBe("original");
    expect(await generateEmbedding("body", ollama)).toBeNull();
    expect(await askMyBrain("q", notes, ollama)).toContain("不可用");
    expect(await describeImage(png, openai)).toBe("[图片]");
    expect(await transcribeAudio(audio, openai)).toBe("");
});

it.each([null, [], [1, "a"], [{}], "bad", [null]])("rejects invalid embedding %#", async value => {
    respond({ embedding: value });
    respond({ data: [{ embedding: value }] });
    expect(await generateEmbedding("body", ollama)).toBeNull();
    expect(await generateEmbedding("body", openai)).toBeNull();
});

it("passes validated vectors through", async () => {
    respond({ embedding: [0, -1] });
    expect(await generateEmbedding("body", ollama)).toEqual([0, -1]);
    expect(body()).toMatchObject({ model: "nomic-embed-text", prompt: "body" });
    respond({ data: [{ embedding: [1] }] });
    expect(await generateEmbedding("body", openai)).toEqual([1]);
    expect(body()).toMatchObject({ model: "text-embedding-3-small", input: "body" });
});

it("cleans reasoning, quotes and labels from titles", async () => {
    respond({ response: "<think>internal\ntext</think>\n标题：【新标题】" });
    expect(await generateTitle("content", ollama)).toBe("新标题");
    respond(completion('<THINK>internal</THINK> "Short"'));
    expect(await generateTitle("content", openai)).toBe("Short");
});

it.each(["<think>unfinished", "content", 123, null])("rejects unusable title %#", async response => {
    respond({ response });
    expect(await generateTitle("content here", ollama)).toBe("content here");
});

it("bounds context, preserves the question and hides reasoning", async () => {
    respond({ response: "answer<think>unfinished" });
    const result = await askMyBrain("my question", [note("long", "z".repeat(20000))], ollama);
    expect(result).toBe("answer");
    expect(body().prompt.length).toBeLessThan(12500);
    expect(body().prompt).toContain("my question");
    respond(completion("<think>internal</think>OK"));
    expect(await askMyBrain("q", notes, openai)).toBe("OK");
    expect(body().messages[1].content).toContain("[title]\nbody");
    respond({ response: {} });
    expect(await askMyBrain("q", notes, ollama)).toContain("无法");
});

it("rejects unsafe image sources and preserves PNG MIME for OpenAI", async () => {
    expect(await describeImage("data:image/svg+xml;base64,YQ==", openai)).toBe("[图片]");
    expect(fetchMock).not.toHaveBeenCalled();
    respond(completion("cat"));
    expect(await describeImage(png, openai)).toBe("cat");
    expect(body().messages[0].content[1].image_url.url).toBe(png);
    respond({ response: "dog" });
    expect(await describeImage(png, ollama)).toBe("dog");
    expect(body().images).toEqual(["YQ=="]);
    respond({ response: 55 });
    expect(await describeImage("YQ==", ollama)).toBe("[图片]");
});

it("uses the recorded file type and selected language for transcription", async () => {
    respond({ text: " transcript " });
    expect(await transcribeAudio(audio, { ...openai, locale: "en" })).toBe("transcript");
    const data = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(data.get("language")).toBe("en");
    expect((data.get("file") as File).name).toBe("audio.mp4");
});
