// Plugin system for LogosNote
// Allows extending functionality with custom plugins

import { isRecord, readJson, writeJson } from "./storage";

interface PluginNote {
    content: string;
    title: string | null;
    tags?: string[];
}

export interface Plugin {
    id: string;
    name: string;
    version: string;
    description: string;
    enabled: boolean;
    // Lifecycle hooks
    onInit?: () => void | Promise<void>;
    onDestroy?: () => void | Promise<void>;
    // Note hooks
    onNoteCreate?: (note: PluginNote) => PluginNote | Promise<PluginNote>;
    onNoteDelete?: (noteId: string) => void | Promise<void>;
    // UI hooks
    renderNoteExtra?: (noteId: string) => React.ReactNode;
    renderSettingsPanel?: () => React.ReactNode;
    // AI hooks
    transformPrompt?: (prompt: string) => string | Promise<string>;
    processAIResponse?: (response: string) => string | Promise<string>;
}

// Built-in plugins
const builtInPlugins: Plugin[] = [
    {
        id: "markdown-preview",
        name: "Markdown 预览",
        version: "1.0.0",
        description: "实时预览 Markdown 格式",
        enabled: true,
    },
    {
        id: "auto-tag",
        name: "自动标签",
        version: "1.0.0",
        description: "自动从内容中提取标签",
        enabled: false,
        onNoteCreate: async (note) => {
            // Extract hashtags from content
            const tags = note.content.match(/#[\p{L}\p{N}_]+/gu) ?? [];
            return { ...note, tags: [...new Set([...(note.tags ?? []), ...tags])] };
        },
    },
    {
        id: "daily-summary",
        name: "每日总结",
        version: "1.0.0",
        description: "每天自动生成笔记总结",
        enabled: false,
    },
];

const KEY = "logosnote_plugin_settings";

async function runHook<T>(hook: () => T | Promise<T>, fallback: T): Promise<T> {
    try {
        return await hook();
    } catch (error) {
        console.warn("Plugin hook failed", error);
        return fallback;
    }
}

export class PluginManager {
    private plugins = new Map<string, Plugin>();
    private initialization?: Promise<void>;

    init(): Promise<void> {
        return this.initialization ??= this.initialize();
    }

    private async initialize() {
        for (const plugin of builtInPlugins) this.register(plugin);
        const settings = readJson(KEY);
        for (const plugin of this.plugins.values()) {
            const enabled = isRecord(settings) ? settings[plugin.id] : undefined;
            if (typeof enabled === "boolean") plugin.enabled = enabled;
            if (plugin.enabled) await this.start(plugin);
        }
    }

    private async start(plugin: Plugin) {
        plugin.enabled = await runHook(async () => {
            await plugin.onInit?.();
            return true;
        }, false);
    }

    register(plugin: Plugin): void {
        this.plugins.set(plugin.id, { ...plugin });
    }

    async unregister(id: string): Promise<void> {
        const plugin = this.plugins.get(id);
        this.plugins.delete(id);
        if (plugin?.enabled) await runHook(() => plugin.onDestroy?.(), undefined);
    }

    getPlugin(id: string): Plugin | undefined {
        return this.plugins.get(id);
    }

    getAllPlugins(): Plugin[] {
        return Array.from(this.plugins.values());
    }

    getEnabledPlugins(): Plugin[] {
        return this.getAllPlugins().filter((p) => p.enabled);
    }

    async enablePlugin(id: string): Promise<void> {
        const plugin = this.plugins.get(id);
        if (plugin && !plugin.enabled) {
            await this.start(plugin);
            this.saveUserPluginSettings();
        }
    }

    async disablePlugin(id: string): Promise<void> {
        const plugin = this.plugins.get(id);
        if (plugin?.enabled) {
            plugin.enabled = false;
            await runHook(() => plugin.onDestroy?.(), undefined);
            this.saveUserPluginSettings();
        }
    }

    async runNoteCreateHooks(note: PluginNote): Promise<PluginNote> {
        let result = note;
        for (const plugin of this.getEnabledPlugins()) {
            if (!plugin.onNoteCreate) continue;
            const next = await runHook(() => plugin.onNoteCreate!({ ...result }), result);
            if (typeof next?.content === "string" && (next.title === null || typeof next.title === "string")) {
                result = next;
            }
        }
        return result;
    }

    async runNoteDeleteHooks(noteId: string): Promise<void> {
        for (const plugin of this.getEnabledPlugins()) {
            await runHook(() => plugin.onNoteDelete?.(noteId), undefined);
        }
    }

    private async transform(text: string, hook: "transformPrompt" | "processAIResponse") {
        for (const plugin of this.getEnabledPlugins()) {
            const next = await runHook(() => plugin[hook]?.(text), text);
            if (typeof next === "string") text = next;
        }
        return text;
    }

    runTransformPromptHooks(prompt: string) {
        return this.transform(prompt, "transformPrompt");
    }

    runProcessAIResponseHooks(response: string) {
        return this.transform(response, "processAIResponse");
    }

    private saveUserPluginSettings() {
        return writeJson(KEY, Object.fromEntries(this.getAllPlugins().map(p => [p.id, p.enabled])));
    }
}

export const pluginManager = new PluginManager();
