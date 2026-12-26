import Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';
import type {
    StorageAdapter,
    Note,
    CreateNoteInput,
    UpdateNoteInput,
    SmartCluster,
} from './types';

function parseEmbedding(raw: unknown): number[] | null {
    if (typeof raw !== 'string') return null;
    try {
        const value: unknown = JSON.parse(raw);
        return Array.isArray(value) && value.length && value.every(Number.isFinite) ? value : null;
    } catch {
        return null;
    }
}

function magnitude(vector: number[]): number {
    return Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
}

/**
 * SQLite Storage Adapter
 * Local-first storage using better-sqlite3
 */
export class SQLiteStorage implements StorageAdapter {
    private db: Database.Database | null = null;
    private dbPath: string;

    constructor(dbPath: string = 'logosnote.db') {
        this.dbPath = dbPath;
    }

    async initialize(): Promise<void> {
        if (this.db) return;
        const db = new Database(this.dbPath);
        try {
            db.pragma('foreign_keys = ON');
            db.pragma('journal_mode = WAL');
            db.exec(`
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        content_raw TEXT NOT NULL,
        content_formatted TEXT,
        title TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        embedding TEXT,
        group_id TEXT,
        FOREIGN KEY (group_id) REFERENCES clusters(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS clusters (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        summary TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_notes_created_at ON notes(created_at);
      CREATE INDEX IF NOT EXISTS idx_notes_group_id ON notes(group_id);
    `);
            this.db = db;
        } catch (error) {
            db.close();
            throw error;
        }
    }

    async close(): Promise<void> {
        if (this.db) {
            this.db.close();
            this.db = null;
        }
    }

    private ensureDb(): Database.Database {
        if (!this.db) {
            throw new Error('Database not initialized. Call initialize() first.');
        }
        return this.db;
    }

    private rowToNote(row: Record<string, unknown>): Note {
        return {
            id: row.id as string,
            contentRaw: row.content_raw as string,
            contentFormatted: row.content_formatted as string | null,
            title: row.title as string | null,
            createdAt: new Date(row.created_at as string),
            updatedAt: new Date(row.updated_at as string),
            embedding: parseEmbedding(row.embedding),
            groupId: row.group_id as string | null,
        };
    }

    async createNote(input: CreateNoteInput): Promise<Note> {
        const db = this.ensureDb();
        const id = uuidv4();
        const now = new Date().toISOString();

        const stmt = db.prepare(`
      INSERT INTO notes (id, content_raw, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `);

        stmt.run(id, input.contentRaw, now, now);

        return {
            id,
            contentRaw: input.contentRaw,
            contentFormatted: null,
            title: null,
            createdAt: new Date(now),
            updatedAt: new Date(now),
            embedding: null,
            groupId: null,
        };
    }

    async getNote(id: string): Promise<Note | null> {
        const db = this.ensureDb();
        const stmt = db.prepare('SELECT * FROM notes WHERE id = ?');
        const row = stmt.get(id) as Record<string, unknown> | undefined;
        return row ? this.rowToNote(row) : null;
    }

    async getAllNotes(): Promise<Note[]> {
        const db = this.ensureDb();
        const stmt = db.prepare('SELECT * FROM notes ORDER BY created_at DESC');
        const rows = stmt.all() as Record<string, unknown>[];
        return rows.map((row) => this.rowToNote(row));
    }

    async getNotesByDateRange(start: Date, end: Date): Promise<Note[]> {
        const db = this.ensureDb();
        const stmt = db.prepare(`
      SELECT * FROM notes 
      WHERE created_at >= ? AND created_at <= ?
      ORDER BY created_at DESC
    `);
        const rows = stmt.all(start.toISOString(), end.toISOString()) as Record<string, unknown>[];
        return rows.map((row) => this.rowToNote(row));
    }

    async updateNote(input: UpdateNoteInput): Promise<Note> {
        const db = this.ensureDb();
        const now = new Date().toISOString();
        const updates: string[] = ['updated_at = ?'];
        const values: (string | null)[] = [now];

        if (input.contentRaw !== undefined) {
            updates.push('content_raw = ?');
            values.push(input.contentRaw);
        }
        if (input.contentFormatted !== undefined) {
            updates.push('content_formatted = ?');
            values.push(input.contentFormatted);
        }
        if (input.title !== undefined) {
            updates.push('title = ?');
            values.push(input.title);
        }
        if (input.embedding !== undefined) {
            updates.push('embedding = ?');
            values.push(input.embedding === null ? null : JSON.stringify(input.embedding));
        }
        if (input.groupId !== undefined) {
            updates.push('group_id = ?');
            values.push(input.groupId);
        }

        values.push(input.id);
        const stmt = db.prepare(`
      UPDATE notes SET ${updates.join(', ')} WHERE id = ? RETURNING *
    `);
        const row = stmt.get(...values) as Record<string, unknown> | undefined;
        if (!row) throw new Error(`Note not found: ${input.id}`);
        return this.rowToNote(row);
    }

    async deleteNote(id: string): Promise<void> {
        const db = this.ensureDb();
        const stmt = db.prepare('DELETE FROM notes WHERE id = ?');
        stmt.run(id);
    }

    async searchNotes(query: string): Promise<Note[]> {
        const db = this.ensureDb();
        if (!query.trim()) return [];
        const stmt = db.prepare(`
      SELECT * FROM notes
      WHERE content_raw LIKE ? ESCAPE '!' OR title LIKE ? ESCAPE '!'
        OR content_formatted LIKE ? ESCAPE '!'
      ORDER BY created_at DESC
    `);
        const pattern = `%${query.replace(/[!%_]/g, '!$&')}%`;
        const rows = stmt.all(pattern, pattern, pattern) as Record<string, unknown>[];
        return rows.map((row) => this.rowToNote(row));
    }

    async findSimilarNotes(embedding: number[], limit: number = 5): Promise<Note[]> {
        const norm = magnitude(embedding);
        if (!norm || !Number.isFinite(norm) || limit < 1) return [];
        const ranked: { note: Note; score: number }[] = [];
        for (const note of await this.getAllNotes()) {
            const vector = note.embedding;
            if (vector?.length !== embedding.length) continue;
            const dot = vector.reduce((sum, v, i) => sum + v * embedding[i], 0);
            const score = dot / (norm * magnitude(vector));
            if (Number.isFinite(score)) ranked.push({ note, score });
        }
        return ranked.sort((a, b) => b.score - a.score).slice(0, limit).map(({ note }) => note);
    }

    async createCluster(name: string, summary: string | null = null): Promise<SmartCluster> {
        const cluster = { id: uuidv4(), name, summary, createdAt: new Date() };
        this.ensureDb().prepare('INSERT INTO clusters (id, name, summary, created_at) VALUES (?, ?, ?, ?)')
            .run(cluster.id, name, summary, cluster.createdAt.toISOString());
        return cluster;
    }

    async updateCluster(id: string, name: string, summary: string | null): Promise<void> {
        const result = this.ensureDb().prepare('UPDATE clusters SET name = ?, summary = ? WHERE id = ?')
            .run(name, summary, id);
        if (!result.changes) throw new Error(`Cluster not found: ${id}`);
    }

    async deleteCluster(id: string): Promise<void> {
        const db = this.ensureDb();
        db.transaction(() => {
            // Existing databases may predate ON DELETE SET NULL.
            db.prepare('UPDATE notes SET group_id = NULL WHERE group_id = ?').run(id);
            db.prepare('DELETE FROM clusters WHERE id = ?').run(id);
        })();
    }

    async getClusters(): Promise<SmartCluster[]> {
        const db = this.ensureDb();
        const stmt = db.prepare('SELECT * FROM clusters ORDER BY created_at DESC');
        const rows = stmt.all() as Record<string, unknown>[];
        return rows.map((row) => ({
            id: row.id as string,
            name: row.name as string,
            summary: row.summary as string | null,
            createdAt: new Date(row.created_at as string),
        }));
    }

    async getNotesInCluster(clusterId: string): Promise<Note[]> {
        const db = this.ensureDb();
        const stmt = db.prepare('SELECT * FROM notes WHERE group_id = ? ORDER BY created_at DESC');
        const rows = stmt.all(clusterId) as Record<string, unknown>[];
        return rows.map((row) => this.rowToNote(row));
    }
}
