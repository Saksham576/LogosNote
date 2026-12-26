import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Home from "@/app/page";
import { CLUSTERS_KEY, loadNotes, NOTES_KEY, saveNotes } from "@/lib/notes";
import { defaultSettings, loadSettings, saveSettings, SETTINGS_KEY } from "@/lib/settings";
import { MAX_MEDIA_BYTES } from "@/lib/media";
import { embeddingSpace } from "@/lib/ai";
import { note, offline } from "./fixtures";

beforeEach(() => {
    saveSettings(offline);
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => Response.json({ models: [] })));
});
afterEach(() => {
    cleanup();
    history.replaceState({}, "", "/");
});

async function open() {
    await act(async () => { render(<Home />); });
}
const capture = () => screen.getByPlaceholderText(/随手记|Jot down/);
const click = (label: string) => fireEvent.click(screen.getByText(label));
async function save(content: string) {
    fireEvent.change(capture(), { target: { value: content } });
    await act(async () => { fireEvent.keyDown(capture(), { key: "Enter", ctrlKey: true }); });
}
const voice = () => fireEvent.click(screen.getByTitle("语音输入"));
const upload = (type = "image/png", data: BlobPart = "a") => fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File([data], "photo", { type })] },
});

it("hydrates corrupt storage safely, focuses the shortcut and checks AI only once", async () => {
    history.replaceState({}, "", "/?action=new");
    localStorage.setItem(NOTES_KEY, "null");
    localStorage.setItem(SETTINGS_KEY, '{"locale":"ja","ollama":null}');
    await open();
    expect(capture()).toHaveFocus();
    expect(screen.queryByText("还没有笔记")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("笔记数据已损坏");
    expect(fetch).toHaveBeenCalledTimes(1);
    await save("retain this draft");
    expect(capture()).toHaveValue("retain this draft");
    expect(screen.getByRole("alert")).toBeVisible();
});

it("shows checking, aborts old status checks and updates locale on storage events", async () => {
    saveSettings(defaultSettings);
    const request = vi.fn<typeof fetch>().mockImplementation((_, options) =>
        new Promise((_, reject) => options?.signal?.addEventListener("abort", () => reject(new Error()))));
    vi.stubGlobal("fetch", request);
    await open();
    expect(screen.getByText("检测中...")).toBeVisible();
    saveSettings({ ...offline, locale: "en" });
    await act(async () => { window.dispatchEvent(new StorageEvent("storage", { key: SETTINGS_KEY })); });
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByText(/AI Offline/)).toBeVisible();
});

it("retains the draft and existing notes across write failures, then accepts a retry", async () => {
    saveNotes([note("previous")]);
    await open();
    const fail = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
    });
    await save("draft");
    expect(screen.getByRole("alert")).toHaveTextContent("未保存");
    expect(capture()).toHaveValue("draft");
    expect(screen.getByText("保存")).toBeEnabled();
    click("删除");
    expect(screen.getByText("previous")).toBeVisible();
    expect(loadNotes()).toEqual([note("previous")]);
    fail.mockRestore();
    await act(async () => { click("保存"); });
    expect(capture()).toHaveValue("");
    expect(loadNotes().map(n => n.content)).toEqual(["draft", "previous"]);
});

it.each(["title", "embedding"])("never restores deleted records when %s finishes late", async kind => {
    saveNotes([note("old")]);
    saveSettings(defaultSettings);
    let resolve!: (value: Response) => void;
    const delayed = new Promise<Response>(done => { resolve = done; });
    vi.stubGlobal("fetch", vi.fn(async (url: string, options: RequestInit) => {
        const isTitle = url.endsWith("generate");
        if (options.body?.toString().includes("first") && isTitle === (kind === "title")) return delayed;
        return Response.json({ models: [], response: "summary", embedding: [1, 0] });
    }));
    await open();
    await save("first");
    expect(loadNotes()[0].content).toBe("first");
    clickDelete("old");
    await save("second");
    if (kind === "title") clickDelete("first");
    fireEvent.change(capture(), { target: { value: "new draft" } });
    await act(async () => { resolve(Response.json({ response: "late", embedding: [2, 0] })); });
    expect(capture()).toHaveValue("new draft");
    expect(loadNotes().map(n => n.content)).toEqual(kind === "title" ? ["second"] : ["second", "first"]);
    expect(loadNotes()[0].title).toBe("summary");
    if (kind === "embedding") expect(loadNotes()[1].embedding).toEqual([2, 0]);
});

function clickDelete(body: string) {
    const article = screen.getByText(body, { selector: "p" }).closest("article")!;
    fireEvent.click(within(article).getByText("删除"));
}

it("reads other tabs before writing, removes stale groups and updates open search results", async () => {
    await open();
    saveNotes([note("pear"), note("apple")]);
    await save("banana");
    expect(loadNotes()).toHaveLength(3);
    click("📊 分组");
    expect(screen.getAllByRole("article")).toHaveLength(3);
    clickDelete("pear");
    expect(screen.getByText("需要更多笔记来生成分组")).toBeVisible();
    expect(localStorage.getItem(CLUSTERS_KEY)).toBe("[]");
    click("🔍 搜索");
    fireEvent.change(screen.getByPlaceholderText("搜索笔记..."), { target: { value: "Orange" } });
    expect(screen.getByText("没有找到相关笔记")).toBeVisible();
    await save("orange");
    expect(screen.getByRole("article")).toHaveTextContent("orange");
    saveNotes([]);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: NOTES_KEY })); });
    expect(screen.queryByRole("article")).toBeNull();
});

it("uses an older unembedded note as the first RAG context", async () => {
    saveSettings(defaultSettings);
    saveNotes([...Array.from({ length: 6 }, (_, i) => note(String(i))), note("target", "苹果")]);
    const request = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ models: [], response: "answer" }));
    vi.stubGlobal("fetch", request);
    await open();
    click("💬 问答");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "苹果在哪里" } });
    await act(async () => { click("提问"); });
    expect(screen.getByText("answer")).toBeVisible();
    const prompt = JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body)).prompt;
    expect(prompt.indexOf("苹果")).toBeLessThan(prompt.indexOf("---"));
    expect(prompt).toContain("苹果");
});

it.each(["onerror", "onabort"])("recovers from FileReader %s", async event => {
    vi.stubGlobal("FileReader", class {
        readAsDataURL() { (this as unknown as Record<string, () => void>)[event](); }
    });
    await open();
    await act(async () => { upload(); });
    expect(screen.getByRole("alert")).toHaveTextContent("无法读取");
    expect(screen.getByTitle("图片输入")).toBeEnabled();
    expect(loadNotes()).toEqual([]);
});

it("renders only allowed data images and rejects SVG uploads", async () => {
    saveNotes([note("malicious", "hidden", { type: "image", imageUrl: "javascript:x" })]);
    await open();
    expect(screen.queryByRole("img")).toBeNull();
    upload("image/svg+xml");
    expect(screen.getByRole("alert")).toBeVisible();
    upload();
    expect(await screen.findByRole("img")).toHaveAttribute("src", "data:image/png;base64,YQ==");
    expect(screen.getByTitle("图片输入")).toBeEnabled();
});

function microphone() {
    const stop = vi.fn();
    const stream = { getTracks: () => [{ stop }] };
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    return { stop, getUserMedia };
}

class Recorder {
    static isTypeSupported(mime: string) { return mime === "audio/mp4"; }
    state = "inactive";
    ondataavailable!: (event: { data: Blob }) => void;
    onstop!: () => void;
    mimeType: string;
    constructor(public stream: MediaStream, options?: MediaRecorderOptions) {
        this.mimeType = options?.mimeType ?? "audio/ogg;codecs=opus";
    }
    start() { this.state = "recording"; }
    stop() {
        this.state = "inactive";
        this.ondataavailable({ data: new Blob(["a"]) });
        this.onstop();
    }
}

it.each(["mp4", "ogg"])("records %s without overwriting notes saved during capture", async ext => {
    const { stop } = microphone();
    if (ext === "ogg") vi.spyOn(Recorder, "isTypeSupported").mockReturnValue(false);
    vi.stubGlobal("MediaRecorder", Recorder);
    await open();
    await act(async () => { voice(); });
    await save("during recording");
    voice();
    await screen.findByText(/语音备忘录/, { selector: "p" });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(loadNotes().map(n => n.type)).toEqual(["voice", "text"]);
    expect(document.querySelector("audio")).toHaveAttribute("src", `data:audio/${ext};base64,YQ==`);
});

it("releases the microphone on recorder failure", async () => {
    const { stop } = microphone();
    vi.stubGlobal("MediaRecorder", class { constructor() { throw new Error("unsupported"); } });
    await open();
    await act(async () => { voice(); });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("录音失败");
});

it("reports unsupported recording without requesting a stream", async () => {
    vi.stubGlobal("navigator", {});
    await open();
    voice();
    expect(screen.getByRole("alert")).toHaveTextContent("HTTPS");
});

it.each([true, false])("releases microphone on unmount, permission pending=%s", async pending => {
    const { stop } = microphone();
    vi.stubGlobal("MediaRecorder", Recorder);
    await open();
    if (pending) voice();
    else await act(async () => { voice(); });
    await act(async () => { cleanup(); });
    expect(stop).toHaveBeenCalledTimes(1);
});

it("discards cancelled drafts and leaves failed settings saves editable", async () => {
    saveSettings(defaultSettings);
    await open();
    const settings = () => fireEvent.click(screen.getByTitle("设置"));
    settings();
    const url = () => screen.getByPlaceholderText("http://localhost:11434");
    fireEvent.change(url(), { target: { value: "https://other/" } });
    click("关闭");
    settings();
    expect(url()).toHaveValue(defaultSettings.ollama.url);
    const submit = () => fireEvent.click(within(screen.getByRole("dialog")).getByText("保存"));
    fireEvent.change(url(), { target: { value: "javascript:invalid" } });
    submit();
    expect(screen.getByRole("alert")).toHaveTextContent("连接失败");
    fireEvent.change(url(), { target: { value: "http://lan:11434///" } });
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    submit();
    expect(screen.getByRole("alert")).toHaveTextContent("未保存");
    write.mockRestore();
    await act(async () => { submit(); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(loadSettings().ollama.url).toBe("http://lan:11434");
});

it("replaces test timers and clears them on modal close", async () => {
    await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(screen.getByTitle("设置"));
    click("OpenAI");
    await act(async () => { click("测试连接"); });
    expect(screen.getByText(/连接失败/)).toBeVisible();
    click("Ollama");
    await act(async () => { click("测试连接"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await act(async () => { click("✓ 连接成功"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(screen.getByText(/连接成功/)).toBeVisible();
    click("关闭");
    expect(vi.getTimerCount()).toBe(0);
});

it("undoes a deletion without losing a subsequent write from another tab", async () => {
    saveNotes([note("kept")]);
    await open();
    click("删除");
    expect(loadNotes()).toEqual([]);
    saveNotes([note("other")]);
    click("撤销删除");
    expect(loadNotes().map(n => n.id).sort()).toEqual(["kept", "other"]);
    expect(screen.queryByText("撤销删除")).toBeNull();
});

it("does not submit a photo to the AI provider if it cannot be saved", async () => {
    saveSettings(defaultSettings);
    await open();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("quota"); });
    upload();
    expect(await screen.findByRole("alert")).toHaveTextContent("未保存");
    expect(screen.getByTitle("图片输入")).toBeEnabled();
    expect(screen.queryByRole("img")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1); // initial status check
});

it("keeps the saved original if the enriched note exceeds storage quota", async () => {
    await open();
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, data) {
        if (key === NOTES_KEY && JSON.parse(data)[0]?.title) throw new DOMException("quota");
        set.call(this, key, data);
    });
    await save("original");
    expect(loadNotes()[0]).toMatchObject({ content: "original", title: null });
    expect(screen.getByRole("alert")).toHaveTextContent("未保存");
    expect(screen.getByText("original")).toBeVisible();
});

it("releases a stream when the recorder refuses to stop", async () => {
    const { stop } = microphone();
    vi.stubGlobal("MediaRecorder", class extends Recorder {
        stop() { throw Error("stop failed"); }
    });
    await open();
    await act(async () => { voice(); });
    voice();
    expect(stop).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert")).toHaveTextContent("录音失败");
});

it("updates language and OpenAI settings, then displays translated relative times", async () => {
    vi.useFakeTimers({ now: new Date("2025-04-01T02:00:00Z"), toFake: ["Date"] });
    saveNotes([note("a"), note("b", "recent", { createdAt: "2025-04-01T01:59:00Z" })]);
    await open();
    expect(screen.getByText("2 小时前")).toBeVisible();
    expect(screen.getByText("1 分钟前")).toBeVisible();
    fireEvent.click(screen.getByTitle("设置"));
    click("English");
    click("OpenAI");
    fireEvent.change(screen.getByPlaceholderText("sk-..."), { target: { value: "key" } });
    fireEvent.change(screen.getByPlaceholderText("gpt-4o-mini"), { target: { value: "test-model" } });
    await act(async () => { click("Save"); });
    expect(screen.getByText("2 hours ago")).toBeVisible();
    expect(screen.getByText("1 min ago")).toBeVisible();
    expect(loadSettings()).toMatchObject({ locale: "en", openai: { apiKey: "key", model: "test-model" } });
});

it.each(["null", "{}", '{"笔记":\n  "未完'])("exports exact corrupt data %s and requires confirmation before restoring writes", async raw => {
    const create = vi.fn<(blob: Blob) => string>().mockReturnValue("blob:recovery");
    const revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL {
        static createObjectURL = create;
        static revokeObjectURL = revoke;
    });
    localStorage.setItem(NOTES_KEY, raw);
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent("损坏");
    const link = screen.getByRole("link", { name: "下载原始数据" });
    expect(link).toHaveAttribute("download", "logosnote-recovery.txt");
    expect(link).toHaveAttribute("href", "blob:recovery");
    const reader = new FileReader();
    const exported = new Promise(resolve => { reader.onload = () => resolve(reader.result); });
    reader.readAsText(create.mock.calls[0][0]);
    expect(await exported).toBe(raw);
    expect(screen.getByLabelText("查看并复制原始数据")).toHaveValue(raw);
    await save("draft");
    click("重置笔记存储");
    expect(screen.getByText(/无法撤销/)).toBeVisible();
    click("取消");
    expect(localStorage.getItem(NOTES_KEY)).toBe(raw);
    click("重置笔记存储");
    click("确认删除并重置");
    expect(revoke).toHaveBeenCalledWith("blob:recovery");
    expect(localStorage.getItem(NOTES_KEY)).toBe("[]");
    expect(loadSettings()).toEqual(offline);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(capture()).toHaveValue("draft");
    await act(async () => { click("保存"); });
    expect(loadNotes()[0].content).toBe("draft");
});

it("does not offer destructive recovery on a read error", async () => {
    saveNotes([note("kept")]);
    const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("blocked"); });
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent("无法读取本机笔记");
    expect(screen.queryByText("重置笔记存储")).toBeNull();
    await save("draft");
    read.mockRestore();
    expect(loadNotes()).toEqual([note("kept")]);
    await act(async () => { click("保存"); });
    expect(loadNotes().map(n => n.content)).toEqual(["draft", "kept"]);
});

it("refuses a stale reset if another tab has recovered the notes", async () => {
    await open();
    localStorage.setItem(NOTES_KEY, "{");
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: NOTES_KEY })); });
    click("重置笔记存储");
    saveNotes([note("recovered")]);
    click("确认删除并重置");
    expect(screen.getByRole("alert")).toHaveTextContent("未重置");
    expect(screen.getByText("recovered")).toBeVisible();
    expect(loadNotes()).toEqual([note("recovered")]);
});

it("rejects oversized images and recordings before base64 conversion", async () => {
    const { stop } = microphone();
    const bytes = new Uint8Array(MAX_MEDIA_BYTES + 1);
    const read = vi.spyOn(FileReader.prototype, "readAsDataURL");
    vi.stubGlobal("MediaRecorder", class extends Recorder {
        stop() {
            this.ondataavailable({ data: new Blob([bytes]) });
            this.onstop();
        }
    });
    await open();
    await act(async () => { upload("image/jpeg", bytes); });
    expect(screen.getByRole("alert")).toHaveTextContent("1 MiB");
    expect(screen.getByTitle("图片输入")).toBeEnabled();
    await act(async () => { voice(); });
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => { voice(); });
    expect(screen.getByRole("alert")).toHaveTextContent("1 MiB");
    expect(stop).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
    expect(loadNotes()).toEqual([]);
});

it.each([false, true])("enriches a saved image by ID after description, deleted=%s", async deleted => {
    saveSettings(defaultSettings);
    let describe!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { describe = resolve; });
    const request = vi.fn(async (url: string, options: RequestInit) => {
        if (url.endsWith("/api/tags")) return Response.json({ models: [] });
        const body = JSON.parse(String(options.body));
        if (body.images) return pending;
        return Response.json({ response: "photo title", embedding: [1, 2] });
    });
    vi.stubGlobal("fetch", request);
    await open();
    upload();
    await screen.findByRole("img");
    const [original] = loadNotes();
    expect(original).toMatchObject({ content: "[图片]", title: null, imageUrl: "data:image/png;base64,YQ==" });
    expect(JSON.parse(String(request.mock.calls[1][1].body))).toMatchObject({ model: "llava", images: ["YQ=="] });
    if (deleted) clickDelete("[图片]");
    await save("newer");
    const newer = loadNotes()[0];
    await act(async () => { describe(Response.json({ response: "a red apple" })); });
    const prompts = request.mock.calls.slice(-2).map(([, options]) => JSON.parse(String(options.body)).prompt);
    expect(prompts).toEqual([expect.stringContaining("a red apple"), "a red apple"]);
    if (deleted) {
        expect(screen.queryByRole("img")).toBeNull();
        expect(loadNotes()).toEqual([newer]);
    } else {
        expect(screen.getByText("a red apple")).toBeVisible();
        expect(loadNotes()).toEqual([newer, {
            ...original, content: "a red apple", title: "photo title",
            embedding: [1, 2], embeddingSpace: embeddingSpace(defaultSettings),
        }]);
    }
});

it("keeps raw text accessible when the webview cannot create a download URL", async () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => { throw Error("unavailable"); });
    localStorage.setItem(NOTES_KEY, "{broken");
    await open();
    expect(screen.queryByRole("link")).toBeNull();
    click("查看并复制原始数据");
    const text = screen.getByLabelText("查看并复制原始数据") as HTMLTextAreaElement;
    text.focus();
    expect(text.value.slice(text.selectionStart, text.selectionEnd)).toBe("{broken");
});
