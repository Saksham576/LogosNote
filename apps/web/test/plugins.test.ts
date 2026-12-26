import { expect, it, vi } from "vitest";
import { PluginManager, type Plugin } from "@/lib/plugins";

const base: Plugin = { id: "test", enabled: true, name: "", version: "1", description: "" };
const key = "logosnote_plugin_settings";

it("shares one initialization promise and handles failing plugins independently", async () => {
    const manager = new PluginManager();
    const init = vi.fn();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    manager.register({ ...base, onInit: () => { throw Error(); } });
    manager.register({ ...base, id: "good", onInit: init });
    await Promise.all([manager.init(), manager.init()]);
    expect(init).toHaveBeenCalledTimes(1);
    expect(manager.getPlugin("test")?.enabled).toBe(false);
    expect(base.enabled).toBe(true);
});

it("validates saved preferences, extracts tags and isolates manager defaults", async () => {
    localStorage.setItem(key, JSON.stringify({ "auto-tag": true, "markdown-preview": "false" }));
    const manager = new PluginManager();
    await manager.init();
    expect(manager.getPlugin("markdown-preview")?.enabled).toBe(true);
    const note = { content: "#苹果 #abc #苹果", title: null };
    expect(await manager.runNoteCreateHooks(note)).toEqual({ ...note, tags: ["#苹果", "#abc"] });
    localStorage.clear();
    const fresh = new PluginManager();
    await fresh.init();
    expect(await fresh.runNoteCreateHooks(note)).toEqual(note);
});

it("isolates broken hooks without suppressing later results or cleanup", async () => {
    const manager = new PluginManager();
    const fail = () => { throw Error("hook"); };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    manager.register({ ...base, onNoteCreate: fail, onNoteDelete: fail, transformPrompt: fail, processAIResponse: fail });
    const deleted = vi.fn();
    const destroyed = vi.fn();
    manager.register({
        ...base, id: "next", onNoteDelete: deleted, onDestroy: async () => { await Promise.resolve(); destroyed(); },
        onNoteCreate: n => ({ ...n, title: "title" }),
        transformPrompt: s => s + "?", processAIResponse: s => s + "!",
    });
    expect(await manager.runNoteCreateHooks({ title: null, content: "" })).toMatchObject({ title: "title" });
    expect(await manager.runTransformPromptHooks("ask")).toBe("ask?");
    expect(await manager.runProcessAIResponseHooks("yes")).toBe("yes!");
    await manager.runNoteDeleteHooks("a");
    expect(deleted).toHaveBeenCalledWith("a");
    await manager.unregister("next");
    expect(destroyed).toHaveBeenCalledOnce();
    expect(manager.getPlugin("next")).toBeUndefined();
});

it("persists toggles and tolerates blocked storage", async () => {
    const manager = new PluginManager();
    const destroy = vi.fn();
    manager.register({ ...base, onDestroy: destroy });
    await manager.disablePlugin(base.id);
    expect(destroy).toHaveBeenCalledOnce();
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ test: false });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error(); });
    await manager.enablePlugin(base.id);
    expect(manager.getEnabledPlugins()).toHaveLength(1);
});
