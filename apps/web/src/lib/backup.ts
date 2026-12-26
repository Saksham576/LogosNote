import { validateNote, type Note } from "./notes";
import { isRecord } from "./storage";

// Only notes belong in portable backups. Settings contain provider credentials.
export function exportNotes(notes: Note[]): string {
    return JSON.stringify({ schemaVersion: 1, notes: validate(notes) });
}

export function importNotes(json: string): Note[] {
    const data: unknown = JSON.parse(json);
    if (!isRecord(data) || data.schemaVersion !== 1) throw new Error("Unsupported backup");
    return validate(data.notes);
}

function validate(values: unknown): Note[] {
    if (!Array.isArray(values)) throw new Error("Missing notes");
    const seen = new Set<string>();
    return values.map(value => {
        const note = validateNote(value);
        if (!note || seen.has(note.id)) {
            throw new Error("Invalid or duplicate note");
        }
        seen.add(note.id);
        return note;
    });
}
