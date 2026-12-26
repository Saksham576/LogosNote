import { readFileSync } from "node:fs";
import "../public/sw.js";
import { beforeEach, expect, it, vi } from "vitest";
import manifest from "../public/manifest.json";
import tauri from "../src-tauri/tauri.conf.json";

const cache = { addAll: vi.fn(), put: vi.fn(), match: vi.fn() };
const storage = { open: vi.fn(), keys: vi.fn(), delete: vi.fn() };
const network = vi.fn();

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", network);
    vi.stubGlobal("caches", storage);
    storage.open.mockResolvedValue(cache);
});

function dispatch(path: string, options: object = {}) {
    const request = { url: new URL(path, location.origin).href, method: "GET", headers: new Headers(), ...options };
    const respondWith = vi.fn<(value: Promise<Response>) => void>();
    self.dispatchEvent(Object.assign(new Event("fetch"), { request, respondWith }));
    return respondWith.mock.calls[0]?.[0];
}

it.each(["https://external.test/file", "http://localhost:11434/api/tags", "chrome-extension://abc/script",
    "/api/tags", "/ollama/api/tags", "/v1/models"])("bypasses %s", url => {
    expect(dispatch(url)).toBeUndefined();
    expect(network).not.toHaveBeenCalled();
});

it.each([{ method: "POST" }, { headers: new Headers({ Range: "bytes=0-100" }) },
    { headers: new Headers({ Authorization: "test" }) }])("bypasses non-cacheable request %#", options => {
    expect(dispatch("/file", options)).toBeUndefined();
});

it.each([{ status: 206 }, { status: 404 }, { status: 500 }, { type: "opaque" }, { redirected: true },
    { headers: new Headers({ "Cache-Control": "no-store" }) }])("does not cache response %#", async overrides => {
    const response = { ok: true, status: 200, type: "basic", headers: new Headers(), ...overrides };
    network.mockResolvedValue(response);
    expect(await dispatch("/file")).toBe(response);
    expect(storage.open).not.toHaveBeenCalled();
});

it("returns a successful response even if storing the clone fails", async () => {
    const response = { ok: true, status: 200, type: "basic", headers: new Headers(), clone: () => "copy" };
    network.mockResolvedValue(response);
    cache.put.mockRejectedValue(new Error("full"));
    expect(await dispatch("/file")).toBe(response);
    expect(cache.put).toHaveBeenCalledWith(expect.objectContaining({ method: "GET" }), "copy");
});

it("uses cached assets offline, falls back to home only for navigation, otherwise returns 503", async () => {
    network.mockRejectedValue(new Error("offline"));
    const asset = new Response("css");
    const home = new Response("home");
    cache.match.mockResolvedValueOnce(asset).mockImplementation(async key => key === "/" ? home : undefined);
    expect(await dispatch("/style")).toBe(asset);
    expect(await dispatch("/page", { mode: "navigate" })).toBe(home);
    expect((await dispatch("/missing"))?.status).toBe(503);
    storage.open.mockRejectedValue(new Error("blocked"));
    expect((await dispatch("/page", { mode: "navigate" }))?.status).toBe(503);
});

it("preloads the shell and removes only stale LogosNote caches", async () => {
    const waitUntil = vi.fn<(job: Promise<void>) => void>();
    vi.stubGlobal("skipWaiting", vi.fn());
    vi.stubGlobal("clients", { claim: vi.fn() });
    self.dispatchEvent(Object.assign(new Event("install"), { waitUntil }));
    await waitUntil.mock.calls[0][0];
    expect(cache.addAll).toHaveBeenCalledWith(expect.arrayContaining(["/", "/manifest.json"]));
    storage.keys.mockResolvedValue(["logosnote-v1", storage.open.mock.calls[0][0], "other"]);
    self.dispatchEvent(Object.assign(new Event("activate"), { waitUntil }));
    await waitUntil.mock.calls[1][0];
    expect(storage.delete.mock.calls).toEqual([["logosnote-v1"]]);
});

it("ships PNGs with all declared manifest dimensions", () => {
    for (const icon of [...manifest.icons, ...manifest.shortcuts.flatMap(s => s.icons)]) {
        const bytes = readFileSync(new URL("../public" + icon.src, import.meta.url));
        expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
        expect(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`).toBe(icon.sizes);
    }
});

it("allows desktop media and AI endpoints without expanding script execution", () => {
    const policy = tauri.app.security.csp;
    expect(policy).toContain("img-src 'self' data: blob:");
    expect(policy).toContain("media-src 'self' data: blob:");
    expect(policy).not.toContain("unsafe-eval");
    const directives = policy.split(";").map(rule => rule.trim().split(/\s+/));
    expect(directives.filter(([name]) => name === "connect-src")).toEqual([[
        "connect-src", "'self'", "https://api.openai.com", "http://localhost:*", "http://127.0.0.1:*",
    ]]);
});
