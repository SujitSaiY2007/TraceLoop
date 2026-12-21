// Notes (REQ-3).

export const MAX_TITLE_LENGTH = 80;
export const MAX_BODY_LENGTH = 10000;

export interface Note {
  id: number;
  title: string;
  body: string;
  archived: boolean;
  pinned: boolean;
  createdAt: number;
}

export class NoteBook {
  private notes: Note[] = [];
  private nextId = 1;

  constructor(private now: () => number = Date.now) {}

  create(title: string, body = ''): Note {
    if (title.length > MAX_TITLE_LENGTH) {
      throw new Error(`Title is longer than ${MAX_TITLE_LENGTH} characters`);
    }
    if (body.length > MAX_BODY_LENGTH) {
      throw new Error('Note is too long');
    }
    const note: Note = { id: this.nextId++, title, body, archived: false, pinned: false, createdAt: this.now() };
    this.notes.push(note);
    return note;
  }

  get(id: number): Note | undefined {
    return this.notes.find((note) => note.id === id);
  }

  search(query: string): Note[] {
    const q = query.toLowerCase();
    return this.notes.filter((note) => note.title.toLowerCase().includes(q));
  }

  archive(id: number): void {
    const note = this.get(id);
    if (note) note.archived = true;
  }

  delete(id: number): void {
    this.notes = this.notes.filter((note) => note.id !== id);
  }

  pin(id: number): void {
    const note = this.get(id);
    if (note) note.pinned = true;
  }

  list(): Note[] {
    const pinned = this.notes.filter((note) => note.pinned);
    const rest = this.notes.filter((note) => !note.pinned);
    return [...sortByDate(pinned), ...sortByDate(rest)];
  }
}

/** Newest first. */
export function sortByDate(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => b.createdAt - a.createdAt);
}

export function wordCount(note: Note): number {
  return note.body.split(/\s+/).filter(Boolean).length;
}

export function exportMarkdown(note: Note): string {
  return `# ${note.title}\n\n${note.body}\n`;
}
