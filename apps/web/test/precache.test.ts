import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ readFile: vi.fn(), readdir: vi.fn(), writeFile: vi.fn() }));
vi.mock("node:fs/promises", () => files);

beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
});

it("injects the build ID and sorted recursive static assets into the exported worker only", async () => {
    const source = readFileSync(join(import.meta.dirname, "../public/sw.js"), "utf8");
    files.readdir.mockResolvedValue([
        join("media", "font.woff2"), "ignored.js.map", "image.png", join("chunks", "app.js"),
        "style.css", "chunks", "font.woff",
    ]);
    files.readFile.mockResolvedValueOnce("release-42\n").mockResolvedValueOnce(source);
    await import("../scripts/precache.mjs");
    expect(files.readdir).toHaveBeenCalledExactlyOnceWith("out/_next/static", { recursive: true });
    expect(files.readFile.mock.calls).toEqual([[".next/BUILD_ID", "utf8"], ["public/sw.js", "utf8"]]);
    const config = {
        buildId: "release-42",
        assets: ["/_next/static/chunks/app.js", "/_next/static/font.woff",
            "/_next/static/media/font.woff2", "/_next/static/style.css"],
    };
    expect(files.writeFile).toHaveBeenCalledExactlyOnceWith("out/sw.js",
        `self.__LOGOSNOTE_BUILD__ = ${JSON.stringify(config)};\n${source}`);
});

it("fails before writing a worker when the export lacks JS", async () => {
    files.readdir.mockResolvedValue(["app.css", "app.js.map"]);
    await expect(import("../scripts/precache.mjs")).rejects.toThrow("Missing static export");
    expect(files.writeFile).not.toHaveBeenCalled();
});
