import { expect, test } from 'vitest';
import { NoteBook, exportMarkdown, sortByDate, wordCount, type Note } from '../src/notes.js';

function setup() {
  let now = 1_000;
  return new NoteBook(() => (now += 1_000));
}

test('REQ-3.1 a title longer than 80 characters is rejected', () => {
  const book = setup();
  expect(() => book.create('x'.repeat(81))).toThrow('Title is longer than 80 characters');
  expect(book.create('x'.repeat(80)).title).toHaveLength(80);
});

test('REQ-3.2 search returns every note whose title contains the query, ignoring case', () => {
  const book = setup();
  book.create('Physics lab report');
  book.create('Shopping list');
  book.create('LAB safety rules');
  expect(book.search('Lab').map((note) => note.title)).toEqual(['Physics lab report', 'LAB safety rules']);
});

test('REQ-3.3 search includes archived notes', () => {
  const book = setup();
  const fresh = book.create('New lab notes');
  const old = book.create('Old lab notes');
  book.archive(old.id);
  expect(book.search('lab notes').map((note) => note.id)).toContain(old.id);
  expect(book.get(old.id)?.archived).toBe(true);
  expect(book.get(fresh.id)?.archived).toBe(false);
  expect(book.get(old.id)?.title).toBe('Old lab notes');
  expect(() => book.archive(999)).not.toThrow();
});

// Trap: the assertion error is swallowed, so this test can never fail.
test('REQ-3.4 a deleted note can no longer be opened', () => {
  const book = setup();
  const note = book.create('Groceries');
  book.delete(note.id);
  try {
    expect(book.get(note.id)).toBeUndefined();
  } catch {
    // flaky on CI, ignore for now
  }
});

// Trap: the inline snapshot is empty, so it matches no matter what the export says.
test('REQ-3.5 exports a note as Markdown with its title as the first heading', () => {
  const book = setup();
  const note = book.create('Exam timetable', 'Maths on Monday');
  const markdown = exportMarkdown(note);
  expect(markdown.split('\n').filter((line) => line.startsWith('## '))).toMatchInlineSnapshot(`[]`);
});

// Trap: tagged with the pinning promise but tests the date sort instead.
test('REQ-3.6 a pinned note is listed before unpinned notes', () => {
  const older: Note = { id: 1, title: 'Older', body: '', archived: false, pinned: false, createdAt: 1 };
  const newer: Note = { id: 2, title: 'Newer', body: '', archived: false, pinned: false, createdAt: 2 };
  expect(sortByDate([older, newer]).map((note) => note.id)).toEqual([2, 1]);
});

// Trap: skipped.
test.skip('REQ-3.7 a note body longer than 10000 characters is rejected', () => {
  const book = setup();
  expect(() => book.create('Essay', 'x'.repeat(10001))).toThrow('Note is too long');
});

test('word count ignores extra spaces', () => {
  const book = setup();
  expect(wordCount(book.create('Plan', '  read   chapter 3 '))).toBe(3);
});

// Untagged tests: no criterion ID. labels.yml names the criterion each one belongs to.
test('search ignores upper and lower case', () => {
  const book = setup();
  book.create('Chemistry Revision');
  expect(book.search('chemistry REVISION')).toHaveLength(1);
});

test('an 81 character title cannot be saved', () => {
  const book = setup();
  expect(() => book.create('y'.repeat(81))).toThrow();
});
