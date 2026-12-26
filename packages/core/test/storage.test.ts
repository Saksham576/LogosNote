import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SQLiteStorage } from '../src';

let db: SQLiteStorage;
const start = new Date('2025-01-01T00:00:00Z');
beforeEach(async () => {
    vi.useFakeTimers({ now: start });
    db = new SQLiteStorage(':memory:');
    await db.initialize();
});
afterEach(async () => db.close());

it('keeps the same database across initialize and releases it on close', async () => {
    const note = await db.createNote({ contentRaw: 'hello' });
    await db.initialize();
    expect(await db.getNote(note.id)).toEqual(note);
    await db.close();
    await db.close();
    await expect(db.getAllNotes()).rejects.toThrow('not initialized');
    await db.initialize();
    expect(await db.getNote(note.id)).toBeNull();
});

it('orders newest first, with inclusive date bounds', async () => {
    const a = await db.createNote({ contentRaw: 'first' });
    vi.advanceTimersByTime(1000);
    const b = await db.createNote({ contentRaw: 'second' });
    expect(await db.getAllNotes()).toEqual([b, a]);
    expect(await db.getNotesByDateRange(start, b.createdAt)).toEqual([b, a]);
    expect(await db.getNotesByDateRange(start, start)).toEqual([a]);
    await db.deleteNote(a.id);
    await expect(db.updateNote({ id: a.id })).rejects.toThrow('Note not found');
    expect(await db.getNote(a.id)).toBeNull();
});

it('preserves omitted fields, clears nullable fields and returns the updated row', async () => {
    const { id } = await db.createNote({ contentRaw: 'before' });
    const group = await db.createCluster('test');
    const fields = { title: 'title', contentFormatted: 'html', embedding: [1, 2], groupId: group.id };
    await db.updateNote({ id, ...fields });
    vi.advanceTimersByTime(200);
    const row = await db.updateNote({ id, contentRaw: 'after' });
    expect(row).toMatchObject({ ...fields, contentRaw: 'after', updatedAt: new Date() });
    const empty = { title: null, contentFormatted: null, embedding: null, groupId: null };
    expect(await db.updateNote({ id, ...empty })).toMatchObject(empty);
    expect(await db.getNote(id)).toMatchObject(empty);
});

it('enforces references and retains notes on cluster deletion', async () => {
    const { id } = await db.createNote({ contentRaw: 'body' });
    await expect(db.updateNote({ id, groupId: 'missing' })).rejects.toThrow(/FOREIGN KEY/);
    const cluster = await db.createCluster('group', 'summary');
    expect(await db.getClusters()).toEqual([cluster]);
    await db.updateCluster(cluster.id, 'edited', null);
    expect(await db.getClusters()).toEqual([{ ...cluster, name: 'edited', summary: null }]);
    const note = await db.updateNote({ id, groupId: cluster.id });
    expect(await db.getNotesInCluster(cluster.id)).toEqual([note]);
    await db.deleteCluster(cluster.id);
    expect(await db.getClusters()).toEqual([]);
    expect(await db.getNote(id)).toEqual({ ...note, groupId: null });
    await expect(db.updateCluster(cluster.id, 'gone', null)).rejects.toThrow('not found');
});

it.each(['%', '_', '!', '\\', "'"])('searches for literal %s', async (token) => {
    await db.createNote({ contentRaw: '1000' });
    const hit = await db.createNote({ contentRaw: '100' + token });
    expect(await db.searchNotes(token)).toEqual([hit]);
});

it('includes titles and formatted text, ignoring empty queries', async () => {
    const { id } = await db.createNote({ contentRaw: 'text' });
    const updated = await db.updateNote({ id, title: 'Hello', contentFormatted: '苹果' });
    expect(await db.searchNotes('hello')).toEqual([updated]);
    expect(await db.searchNotes('苹果')).toEqual([updated]);
    expect(await db.searchNotes('  ')).toEqual([]);
});

it.each(['{', 'null', '{}', '[]', '["2"]', '[1e999]'])('recovers a damaged embedding %s', async (raw) => {
    const note = await db.createNote({ contentRaw: 'recover' });
    db['db']!.prepare('UPDATE notes SET embedding = ?').run(raw);
    expect(await db.getAllNotes()).toEqual([note]);
    expect(await db.searchNotes('cover')).toEqual([note]);
});

it('ranks by cosine, skipping zero and incompatible vectors', async () => {
    const rows = [];
    for (const embedding of [[-2, 0], [0, 0], [1, 1], [1], [1, 0]]) {
        const { id } = await db.createNote({ contentRaw: String(embedding) });
        rows.push(await db.updateNote({ id, embedding }));
    }
    expect(await db.findSimilarNotes([1, 0])).toEqual([rows[4], rows[2], rows[0]]);
    expect(await db.findSimilarNotes([2, 0], 1)).toEqual([rows[4]]);
    expect(await db.findSimilarNotes([0, 0])).toEqual([]);
    expect(await db.findSimilarNotes([1], 0)).toEqual([]);
});
