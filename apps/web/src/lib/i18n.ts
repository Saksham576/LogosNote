// i18n translations for LogosNote

export type Locale = "zh" | "en";

export interface Translations {
    // Header
    appName: string;
    noteCount: (count: number) => string;
    aiOnline: string;
    aiOffline: string;
    checking: string;
    settings: string;

    // Capture
    placeholder: string;
    saveShortcut: string;
    markdownSupport: string;
    aiAutoTitle: string;
    save: string;
    saving: string;
    saveFailed: string;
    notesUnavailable: string;
    notesCorrupt: string;
    downloadRaw: string;
    copyRaw: string;
    resetNotes: string;
    resetWarning: string;
    confirmReset: string;
    cancel: string;
    resetFailed: string;
    mediaTooLarge: string;
    mediaFailed: string;
    recordingFailed: string;

    // Timeline
    noNotes: string;
    noNotesHint: string;
    delete: string;
    justNow: string;
    minutesAgo: (mins: number) => string;
    hoursAgo: (hours: number) => string;

    // Settings
    settingsTitle: string;
    language: string;
    languageDesc: string;
    aiProvider: string;
    aiProviderDesc: string;
    ollamaUrl: string;
    ollamaModel: string;
    openaiKey: string;
    openaiModel: string;
    close: string;
    testConnection: string;
    connectionSuccess: string;
    connectionFailed: string;
}

export const translations: Record<Locale, Translations> = {
    zh: {
        // Header
        appName: "LogosNote",
        noteCount: (count) => `${count} 条笔记`,
        aiOnline: "🟢 AI",
        aiOffline: "⚪ AI 离线",
        checking: "检测中...",
        settings: "设置",

        // Capture
        placeholder: "随手记点什么...",
        saveShortcut: "⌘ + Enter 保存",
        markdownSupport: "纯文本笔记",
        aiAutoTitle: "✨ AI 自动生成标题",
        save: "保存",
        saving: "保存中...",
        saveFailed: "更改未保存，请检查浏览器存储权限、数据和可用空间。",
        notesUnavailable: "无法读取本机笔记。请检查浏览器存储权限后重试。",
        notesCorrupt: "本机笔记数据已损坏，已暂停保存。请先下载或复制原始数据，再决定是否重置。",
        downloadRaw: "下载原始数据",
        copyRaw: "查看并复制原始数据",
        resetNotes: "重置笔记存储",
        resetWarning: "重置将永久删除本机的原始笔记数据，无法撤销。",
        confirmReset: "确认删除并重置",
        cancel: "取消",
        resetFailed: "未重置笔记。数据可能已更改，或浏览器不允许写入。",
        mediaTooLarge: "图片或录音超过 1 MiB，请压缩图片或缩短录音后重试。",
        mediaFailed: "无法读取媒体文件，请检查文件格式并重试。",
        recordingFailed: "录音失败，请检查浏览器支持、HTTPS 和麦克风权限。",

        // Timeline
        noNotes: "还没有笔记",
        noNotesHint: "在上方输入框开始记录你的想法",
        delete: "删除",
        justNow: "刚刚",
        minutesAgo: (mins) => `${mins} 分钟前`,
        hoursAgo: (hours) => `${hours} 小时前`,

        // Settings
        settingsTitle: "设置",
        language: "语言",
        languageDesc: "选择界面语言",
        aiProvider: "AI 提供商",
        aiProviderDesc: "选择用于生成标题的 AI 服务",
        ollamaUrl: "Ollama 服务地址",
        ollamaModel: "Ollama 模型",
        openaiKey: "OpenAI API Key",
        openaiModel: "OpenAI 模型",
        close: "关闭",
        testConnection: "测试连接",
        connectionSuccess: "连接成功",
        connectionFailed: "连接失败",
    },
    en: {
        // Header
        appName: "LogosNote",
        noteCount: (count) => `${count} note${count !== 1 ? "s" : ""}`,
        aiOnline: "🟢 AI",
        aiOffline: "⚪ AI Offline",
        checking: "Checking...",
        settings: "Settings",

        // Capture
        placeholder: "Jot down something...",
        saveShortcut: "⌘ + Enter to save",
        markdownSupport: "Plain text notes",
        aiAutoTitle: "✨ AI auto-generates title",
        save: "Save",
        saving: "Saving...",
        saveFailed: "Changes could not be saved. Check browser storage permissions, data and free space.",
        notesUnavailable: "Cannot read local notes. Check browser storage permissions and try again.",
        notesCorrupt: "Local notes are corrupted. Saving is paused. Download or copy the raw data before deciding whether to reset.",
        downloadRaw: "Download raw data",
        copyRaw: "View and copy raw data",
        resetNotes: "Reset note storage",
        resetWarning: "Resetting permanently deletes the raw local notes. This cannot be undone.",
        confirmReset: "Confirm deletion and reset",
        cancel: "Cancel",
        resetFailed: "Notes were not reset. The data may have changed or storage may be blocked.",
        mediaTooLarge: "Images and recordings are limited to 1 MiB each. Compress the image or record a shorter memo.",
        mediaFailed: "Cannot read media. Check the file format and try again.",
        recordingFailed: "Cannot record. Check browser support, HTTPS and microphone permissions.",

        // Timeline
        noNotes: "No notes yet",
        noNotesHint: "Start writing in the input above",
        delete: "Delete",
        justNow: "Just now",
        minutesAgo: (mins) => `${mins} min${mins !== 1 ? "s" : ""} ago`,
        hoursAgo: (hours) => `${hours} hour${hours !== 1 ? "s" : ""} ago`,

        // Settings
        settingsTitle: "Settings",
        language: "Language",
        languageDesc: "Choose interface language",
        aiProvider: "AI Provider",
        aiProviderDesc: "Select AI service for title generation",
        ollamaUrl: "Ollama URL",
        ollamaModel: "Ollama Model",
        openaiKey: "OpenAI API Key",
        openaiModel: "OpenAI Model",
        close: "Close",
        testConnection: "Test Connection",
        connectionSuccess: "Connected",
        connectionFailed: "Connection failed",
    },
};

export function getTranslations(locale: Locale): Translations {
    return locale === "en" ? translations.en : translations.zh;
}
