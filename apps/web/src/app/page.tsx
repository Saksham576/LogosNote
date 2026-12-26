"use client";

import { useState, useRef, useEffect, useCallback, useMemo, useSyncExternalStore } from "react";
import Image from "next/image";
import { generateId } from "@/lib/storage";
import { readMedia, imageTypes, MediaTooLargeError, sanitizeMediaUrl } from "@/lib/media";
import { SETTINGS_KEY, loadSettings, saveSettings, generateTitle, checkAIStatus, type Settings } from "@/lib/settings";
import { getTranslations, type Translations, type Locale } from "@/lib/i18n";
import {
  type Note,
  NOTES_KEY,
  readNotes,
  resetCorruptNotes,
  updateNotes,
  saveClusters,
  clusterNotes,
} from "@/lib/notes";
import { embeddingSpace, generateEmbedding, askMyBrain, describeImage } from "@/lib/ai";
import { semanticSearch, relevantNotes } from "@/lib/search";
import SettingsModal from "@/components/SettingsModal";

type ViewMode = "timeline" | "clusters" | "ask" | "search";

function groupNotesByDate(notes: Note[], locale: Locale) {
  const groups: { [key: string]: Note[] } = {};
  notes.forEach((note) => {
    const date = new Date(note.createdAt);
    const dateKey = date.toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
    if (!groups[dateKey]) groups[dateKey] = [];
    groups[dateKey].push(note);
  });
  return groups;
}

function formatRelativeTime(dateStr: string, t: Translations, locale: Locale): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);

  if (diffMins < 1) return t.justNow;
  if (diffMins < 60) return t.minutesAgo(diffMins);
  if (diffHours < 24) return t.hoursAgo(diffHours);
  return date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

// Defer browser storage access until hydration of the static export.
const subscribe = () => () => {};
export default function Home() {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  return hydrated ? <Notebook /> : null;
}

function NotesRecovery({ raw, t, onReset }: { raw: string; t: Translations; onReset: () => void }) {
  const download = useRef<HTMLAnchorElement>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  useEffect(() => {
    const link = download.current;
    if (!link) return;
    try {
      const url = URL.createObjectURL(new Blob([raw], { type: "text/plain;charset=utf-8" }));
      link.href = url;
      return () => URL.revokeObjectURL(url);
    } catch {
      // The raw text remains available for copying in restricted webviews.
      link.removeAttribute("href");
    }
  }, [raw]);

  return (
    <section className="mb-4 rounded-lg border border-red-500 p-4 text-sm">
      <p role="alert" className="text-red-600">{t.notesCorrupt}</p>
      <a ref={download} download="logosnote-recovery.txt" className="underline [&:not([href])]:hidden">{t.downloadRaw}</a>
      <details className="my-2">
        <summary>{t.copyRaw}</summary>
        <textarea readOnly aria-label={t.copyRaw} className="w-full" value={raw} onFocus={e => e.target.select()} />
      </details>
      {confirming === raw ? (
        <>
          <p>{t.resetWarning}</p>
          <button className="mr-4 text-red-600" onClick={() => {
            setConfirming(null);
            onReset();
          }}>{t.confirmReset}</button>
          <button onClick={() => setConfirming(null)}>{t.cancel}</button>
        </>
      ) : (
        <button className="text-red-600" onClick={() => setConfirming(raw)}>{t.resetNotes}</button>
      )}
    </section>
  );
}

function Notebook() {
  const [snapshot, setSnapshot] = useState(readNotes);
  const { notes } = snapshot;
  const [settings, setSettings] = useState(loadSettings);
  const t = getTranslations(settings.locale);
  const [error, setError] = useState("");
  const [deleted, setDeleted] = useState<Note | null>(null);
  const [status, setStatus] = useState<{ settings: Settings; online: boolean }>();
  const aiStatus = status?.settings !== settings ? "checking" : status.online ? "online" : "offline";
  const [inputValue, setInputValue] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("timeline");
  const [isRecording, setIsRecording] = useState(false);
  const [askQuestion, setAskQuestion] = useState("");
  const [askAnswer, setAskAnswer] = useState("");
  const [isAsking, setIsAsking] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchResults = useMemo(() => semanticSearch(searchQuery, notes), [searchQuery, notes]);
  const clusters = useMemo(() => notes.length < 3 ? [] :
    clusterNotes(notes, Math.min(5, Math.ceil(notes.length / 3))), [notes]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingPending = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    if (new URLSearchParams(location.search).get("action") === "new") textareaRef.current?.focus();
    const sync = (event: StorageEvent) => {
      if (event.key === NOTES_KEY || event.key === null) {
        setSnapshot(readNotes());
        setError("");
      }
      if (event.key === SETTINGS_KEY || event.key === null) setSettings(loadSettings());
    };
    window.addEventListener("storage", sync);
    return () => {
      mounted.current = false;
      window.removeEventListener("storage", sync);
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        recorder.onstop = recorder.onerror = null;
        recorder.stream.getTracks().forEach(track => track.stop());
      }
    };
  }, []);

  useEffect(() => {
    // This cache is disposable. The view always derives groups from the notes.
    if (snapshot.status === "ok") saveClusters(clusters);
  }, [clusters, snapshot.status]);

  useEffect(() => {
    document.documentElement.lang = settings.locale === "zh" ? "zh-CN" : "en";
    const controller = new AbortController();
    checkAIStatus(settings, controller.signal).then(online => {
      if (!controller.signal.aborted) setStatus({ settings, online });
    });
    return () => controller.abort();
  }, [settings]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
    }
  }, [inputValue]);

  const handleSettingsSave = (next: Settings) => {
    if (!saveSettings(next)) return false;
    setSettings(next);
    return true;
  };

  const commitNotes = useCallback((change: (current: Note[]) => Note[]) => {
    const next = updateNotes(change);
    if (!next) {
      const latest = readNotes();
      setSnapshot(latest);
      setError(latest.status === "ok" ? t.saveFailed : "");
      return false;
    }
    setSnapshot({ status: "ok", notes: next });
    return true;
  }, [t]);

  const createNote = useCallback((content: string, type: Note["type"] = "text", imageUrl?: string) => {
    const note: Note = {
      id: generateId(), content: content.trim(), title: null,
      createdAt: new Date().toISOString(), type, imageUrl,
    };
    if (!note.content || !commitNotes(current => [note, ...current])) return false;

    // Persist the original immediately. Late enrichment may only patch this record.
    async function enrich() {
      const text = type === "image" && imageUrl ? await describeImage(imageUrl, settings) : note.content;
      const [title, embedding] = await Promise.all([
        generateTitle(text, settings), generateEmbedding(text, settings),
      ]);
      commitNotes(current => {
        const index = current.findIndex(n => n.id === note.id && n.content === note.content);
        if (index < 0) return current;
        const next = current.slice();
        next[index] = {
          ...next[index], content: text, title,
          ...(embedding && { embedding, embeddingSpace: embeddingSpace(settings) }),
        };
        return next;
      });
    }
    void enrich().catch(() => setError(t.saveFailed));
    return true;
  }, [commitNotes, settings, t]);

  const handleSubmit = () => {
    if (!inputValue.trim() || isProcessing) return;
    setError("");
    try {
      if (createNote(inputValue)) setInputValue("");
    } catch {
      setError(t.saveFailed);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleDelete = (id: string) => {
    setError("");
    const removed = notes.find(n => n.id === id);
    if (removed && commitNotes(current => current.filter(n => n.id !== id))) setDeleted(removed);
  };

  const undoDelete = () => {
    if (!deleted) return;
    setError("");
    if (commitNotes(current => current.some(n => n.id === deleted.id) ? current :
      [...current, deleted].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)))) {
      setDeleted(null);
    }
  };

  const latestCreate = useRef(createNote);
  useEffect(() => {
    latestCreate.current = createNote;
  }, [createNote]);

  const startRecording = async () => {
    if (recordingPending.current || mediaRecorderRef.current) return;
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError(t.recordingFailed);
      return;
    }
    recordingPending.current = true;
    let stream: MediaStream | undefined;
    const release = () => {
      stream?.getTracks().forEach(track => track.stop());
      mediaRecorderRef.current = null;
      if (mounted.current) setIsRecording(false);
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) return release();
      const mimeType = ["audio/webm", "audio/mp4", "audio/ogg"].find(mime =>
        MediaRecorder.isTypeSupported?.(mime));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      recorder.ondataavailable = e => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onerror = () => {
        recorder.onstop = null;
        release();
        setError(t.recordingFailed);
      };
      recorder.onstop = async () => {
        release();
        try {
          const type = (recorder.mimeType || chunks[0]?.type || mimeType || "").split(";")[0];
          const url = await readMedia(new Blob(chunks, { type }), "voice");
          const timestamp = new Date().toLocaleTimeString(settings.locale, { hour: "2-digit", minute: "2-digit" });
          const label = settings.locale === "zh" ? "语音备忘录" : "Voice memo";
          latestCreate.current(`🎤 ${label} (${timestamp})`, "voice", url);
        } catch (cause) {
          setError(cause instanceof MediaTooLargeError ? t.mediaTooLarge : t.mediaFailed);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      release();
      setError(t.recordingFailed);
    } finally {
      recordingPending.current = false;
    }
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder?.state !== "recording") return;
    try {
      recorder.stop();
    } catch {
      recorder.onstop = null;
      recorder.stream.getTracks().forEach(track => track.stop());
      mediaRecorderRef.current = null;
      setIsRecording(false);
      setError(t.recordingFailed);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || isProcessing) return;
    setError("");
    setIsProcessing(true);
    try {
      if (!imageTypes.includes(file.type)) throw new Error("Invalid image type");
      const url = await readMedia(file, "image");
      latestCreate.current("[图片]", "image", url);
    } catch (cause) {
      setError(cause instanceof MediaTooLargeError ? t.mediaTooLarge : t.mediaFailed);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleAsk = async () => {
    if (!askQuestion.trim() || isAsking) return;
    setIsAsking(true);
    setAskAnswer("");
    try {
      const context = await relevantNotes(askQuestion, notes, settings);
      setAskAnswer(await askMyBrain(askQuestion, context, settings));
    } finally {
      setIsAsking(false);
    }
  };

  const groupedNotes = groupNotesByDate(notes, settings.locale);

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="sticky top-0 z-10 border-b border-border bg-background/80 backdrop-blur-sm">
        <div className="mx-auto max-w-3xl px-4 py-3">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold tracking-tight">
              <span className="opacity-60">📝</span> {t.appName}
            </h1>
            <div className="flex items-center gap-3">
              <span
                className={`text-xs px-2 py-0.5 rounded-full ${aiStatus === "online"
                  ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                  : aiStatus === "checking" ? "text-secondary" : "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                  }`}
              >
                {aiStatus === "online" ? t.aiOnline : aiStatus === "checking" ? t.checking : t.aiOffline}
              </span>
              <span className="text-sm text-secondary">{t.noteCount(notes.length)}</span>
              <button
                onClick={() => setShowSettings(true)}
                className="rounded-lg p-1.5 text-secondary hover:bg-hover"
                title={t.settings}
              >
                ⚙️
              </button>
            </div>
          </div>

          {/* View Mode Tabs */}
          <div className="mt-3 flex gap-2 flex-wrap">
            {(["timeline", "clusters", "search", "ask"] as ViewMode[]).map((mode) => (
              <button
                key={mode}
                onClick={() => setViewMode(mode)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${viewMode === mode
                  ? "bg-foreground text-background"
                  : "text-secondary hover:bg-hover"
                  }`}
              >
                {mode === "timeline"
                  ? settings.locale === "zh" ? "📅 时间线" : "📅 Timeline"
                  : mode === "clusters"
                    ? settings.locale === "zh" ? "📊 分组" : "📊 Groups"
                    : mode === "search"
                      ? settings.locale === "zh" ? "🔍 搜索" : "🔍 Search"
                      : settings.locale === "zh" ? "💬 问答" : "💬 Ask"}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8">
        {snapshot.status === "unavailable" && <p role="alert" className="mb-3 text-red-600">{t.notesUnavailable}</p>}
        {snapshot.status === "corrupt" && (
          <NotesRecovery raw={snapshot.raw} t={t} onReset={() => {
            const reset = resetCorruptNotes(snapshot.raw);
            setSnapshot(readNotes());
            setError(reset ? "" : t.resetFailed);
          }} />
        )}
        {error && <p role="alert" className="mb-3 text-red-600">{error}</p>}
        {deleted && (
          <button onClick={undoDelete} className="mb-3 text-sm text-accent">
            {settings.locale === "zh" ? "撤销删除" : "Undo delete"}
          </button>
        )}
        {/* Quick Capture */}
        {viewMode !== "ask" && (
          <div className="mb-8">
            <div className="group rounded-xl border border-border bg-background p-4 shadow-sm transition-shadow focus-within:border-accent focus-within:shadow-md">
              <textarea
                ref={textareaRef}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={`${t.placeholder} (${t.saveShortcut})`}
                className="w-full resize-none bg-transparent text-base outline-none placeholder:text-secondary/50"
                rows={1}
              />
              <div className="mt-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {/* Voice Button */}
                  <button
                    onClick={isRecording ? stopRecording : startRecording}
                    className={`rounded-lg p-2 transition-colors ${isRecording
                      ? "bg-red-500 text-white animate-pulse"
                      : "text-secondary hover:bg-hover"
                      }`}
                    title={settings.locale === "zh" ? "语音输入" : "Voice"}
                  >
                    🎤
                  </button>
                  {/* Image Button */}
                  <button
                    disabled={isProcessing}
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-lg p-2 text-secondary hover:bg-hover"
                    title={settings.locale === "zh" ? "图片输入" : "Image"}
                  >
                    🖼️
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={imageTypes.join(",")}
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                  <span className="text-xs text-secondary/60">
                    {aiStatus === "online" ? t.aiAutoTitle : t.markdownSupport}
                  </span>
                </div>
                <button
                  onClick={handleSubmit}
                  disabled={!inputValue.trim() || isProcessing}
                  className="rounded-lg bg-foreground px-4 py-1.5 text-sm font-medium text-background transition-opacity hover:opacity-80 disabled:opacity-40"
                >
                  {isProcessing ? t.saving : t.save}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Ask My Brain View */}
        {viewMode === "ask" && (
          <div className="space-y-6">
            <div className="rounded-xl border border-border bg-background p-4">
              <textarea
                value={askQuestion}
                onChange={(e) => setAskQuestion(e.target.value)}
                placeholder={
                  settings.locale === "zh"
                    ? "问我任何关于你笔记的问题..."
                    : "Ask anything about your notes..."
                }
                className="w-full resize-none bg-transparent text-base outline-none placeholder:text-secondary/50"
                rows={2}
              />
              <div className="mt-3 flex justify-end">
                <button
                  onClick={handleAsk}
                  disabled={!askQuestion.trim() || isAsking}
                  className="rounded-lg bg-foreground px-4 py-1.5 text-sm font-medium text-background transition-opacity hover:opacity-80 disabled:opacity-40"
                >
                  {isAsking
                    ? settings.locale === "zh" ? "思考中..." : "Thinking..."
                    : settings.locale === "zh" ? "提问" : "Ask"}
                </button>
              </div>
            </div>
            {askAnswer && (
              <div className="rounded-xl border border-accent/50 bg-accent/5 p-4">
                <p className="whitespace-pre-wrap text-[15px] leading-relaxed">
                  {askAnswer}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Timeline View */}
        {viewMode === "timeline" && snapshot.status === "ok" && (
          <div className="space-y-8">
            {Object.keys(groupedNotes).length === 0 ? (
              <div className="py-16 text-center">
                <p className="text-lg text-secondary">{t.noNotes}</p>
                <p className="mt-1 text-sm text-secondary/60">{t.noNotesHint}</p>
              </div>
            ) : (
              Object.entries(groupedNotes).map(([date, dateNotes]) => (
                <div key={date}>
                  <h2 className="mb-4 text-sm font-medium text-secondary">{date}</h2>
                  <div className="space-y-3">
                    {dateNotes.map((note) => (
                      <NoteCard
                        key={note.id}
                        note={note}
                        t={t}
                        locale={settings.locale}
                        onDelete={handleDelete}
                      />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Clusters View */}
        {viewMode === "clusters" && (
          <div className="space-y-8">
            {clusters.length === 0 ? (
              <div className="py-16 text-center">
                <p className="text-lg text-secondary">
                  {settings.locale === "zh" ? "需要更多笔记来生成分组" : "Need more notes to generate groups"}
                </p>
              </div>
            ) : (
              clusters.map((cluster) => (
                <div key={cluster.id}>
                  <h2 className="mb-4 text-sm font-medium text-secondary">
                    📁 {cluster.name} ({cluster.noteIds.length})
                  </h2>
                  <div className="space-y-3">
                    {cluster.noteIds.map((noteId) => {
                      const note = notes.find((n) => n.id === noteId);
                      if (!note) return null;
                      return (
                        <NoteCard
                          key={note.id}
                          note={note}
                          t={t}
                          locale={settings.locale}
                          onDelete={handleDelete}
                        />
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Search View */}
        {viewMode === "search" && (
          <div className="space-y-6">
            <div className="rounded-xl border border-border bg-background p-4">
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={settings.locale === "zh" ? "搜索笔记..." : "Search notes..."}
                className="w-full bg-transparent text-base outline-none placeholder:text-secondary/50"
              />
            </div>
            {searchResults.length > 0 ? (
              <div className="space-y-3">
                {searchResults.map((result) => (
                  <article
                    key={result.note.id}
                    className="rounded-lg border border-border bg-background p-4 hover:bg-hover"
                  >
                    <div className="flex items-center justify-between mb-2">
                      {result.note.title && (
                        <h3 className="font-medium">{result.note.title}</h3>
                      )}
                      <span className="text-xs text-secondary">
                        {Math.round(result.score * 100)}% {settings.locale === "zh" ? "相关" : "match"}
                      </span>
                    </div>
                    <p className="text-sm text-foreground/80 line-clamp-2">
                      {result.note.content}
                    </p>
                    {result.highlights.length > 0 && (
                      <p className="mt-2 text-xs text-accent">
                        ...{result.highlights[0]}...
                      </p>
                    )}
                  </article>
                ))}
              </div>
            ) : searchQuery ? (
              <p className="text-center text-secondary py-8">
                {settings.locale === "zh" ? "没有找到相关笔记" : "No matching notes"}
              </p>
            ) : (
              <p className="text-center text-secondary py-8">
                {settings.locale === "zh" ? "输入关键词搜索" : "Enter keywords to search"}
              </p>
            )}
          </div>
        )}
      </main>

      <SettingsModal
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
        settings={settings}
        onSave={handleSettingsSave}
        t={t}
      />
    </div>
  );
}

function NoteCard({
  note,
  locale,
  t,
  onDelete,
}: {
  note: Note;
  locale: Locale;
  t: Translations;
  onDelete: (id: string) => void;
}) {
  const mediaUrl = sanitizeMediaUrl(note.imageUrl, note.type);
  return (
    <article className="group rounded-lg border border-border bg-background p-4 transition-colors hover:border-secondary/30 hover:bg-hover">
      {note.type === "image" && mediaUrl && (
        <Image
          unoptimized
          width={768}
          height={192}
          src={mediaUrl}
          alt="Note image"
          className="mb-3 max-h-48 w-auto rounded-lg object-contain"
        />
      )}
      {note.type === "voice" && mediaUrl && (
        <audio
          src={mediaUrl}
          controls
          className="mb-3 w-full"
        />
      )}
      {note.title && <h3 className="mb-2 font-medium leading-snug">{note.title}</h3>}
      <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-foreground/90">
        {note.content}
      </p>
      <div className="mt-3 flex items-center justify-between text-xs text-secondary/60">
        <div className="flex items-center gap-2">
          {note.type === "voice" && <span>🎤</span>}
          {note.type === "image" && <span>🖼️</span>}
          <time>{formatRelativeTime(note.createdAt, t, locale)}</time>
        </div>
        <button
          onClick={() => onDelete(note.id)}
          className="text-red-500 hover:text-red-600"
        >
          {t.delete}
        </button>
      </div>
    </article>
  );
}
