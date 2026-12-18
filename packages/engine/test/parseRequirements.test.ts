import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { RequirementsError, extractMeaning, parseRequirements } from '../src/index.js';

const SAMPLE = `# Campus Notes

## REQ-2 Account lockout
Why: stop password guessing.

- REQ-2.1 WHEN a user fails to log in 3 times in a row, THE SYSTEM SHALL lock the account.
- REQ-2.2 WHEN an account is locked, THE SYSTEM SHALL show the message "Account locked".
- REQ_2_3 WHEN a locked account waits 15 minutes,
  THE SYSTEM SHALL unlock it.

\`\`\`
- REQ-9.9 inside a code fence, not a criterion
\`\`\`

## REQ-3 Cart
- REQ-3.1 WHEN the cart holds more than 10 items, THE SYSTEM SHALL not charge shipping.
`;

describe('requirements parser', () => {
  test('REQ-1.1 records every criterion ID, wording and meaning words', () => {
    const doc = parseRequirements(SAMPLE, 'requirements.md');
    expect(doc.criteria.map((c) => c.id)).toEqual(['REQ-2.1', 'REQ-2.2', 'REQ-2.3', 'REQ-3.1']);
    expect(doc.requirements.map((r) => [r.id, r.title, r.why])).toEqual([
      ['REQ-2', 'Account lockout', 'stop password guessing.'],
      ['REQ-3', 'Cart', undefined],
    ]);

    const [lock, message, unlock, cart] = doc.criteria;
    expect(lock!.text).toBe('WHEN a user fails to log in 3 times in a row, THE SYSTEM SHALL lock the account.');
    expect(lock!.line).toBe(6);
    expect(lock!.meaning).toEqual(
      expect.arrayContaining([
        { kind: 'number', value: '3' },
        { kind: 'unit', value: 'time' },
        { kind: 'modal', value: 'shall' },
        { kind: 'condition', value: 'when' },
      ]),
    );
    expect(message!.meaning).toContainEqual({ kind: 'quoted', value: 'Account locked' });
    // A continuation line belongs to the bullet above it.
    expect(unlock!.text).toBe('WHEN a locked account waits 15 minutes, THE SYSTEM SHALL unlock it.');
    expect(unlock!.meaning).toEqual(expect.arrayContaining([{ kind: 'number', value: '15' }, { kind: 'unit', value: 'minute' }]));
    expect(cart!.meaning).toEqual(
      expect.arrayContaining([
        { kind: 'comparator', value: 'more than' },
        { kind: 'number', value: '10' },
        { kind: 'unit', value: 'item' },
        { kind: 'negation', value: 'not' },
      ]),
    );
  });

  test('REQ-1.1 reads TraceLoop’s own requirements.md: 38 promises in 7 requirements', () => {
    const doc = parseRequirements(readFileSync(new URL('../../../requirements.md', import.meta.url), 'utf8'));
    expect(doc.criteria).toHaveLength(38);
    expect(doc.requirements.map((r) => r.id)).toEqual(['REQ-1', 'REQ-2', 'REQ-3', 'REQ-4', 'REQ-5', 'REQ-6', 'REQ-7']);
    // IDs quoted inside wording are names, not numbers.
    const matcher = doc.criteria.find((c) => c.id === 'REQ-1.4')!;
    expect(matcher.meaning.filter((t) => t.kind === 'number')).toEqual([]);
  });

  test('REQ-1.2 stops with an error naming the ID and both line numbers when two criteria share an ID', () => {
    const md = `## REQ-1 Login\n- REQ-1.1 WHEN a, THE SYSTEM SHALL b.\n- REQ-1.2 WHEN c, THE SYSTEM SHALL d.\n\n- REQ_1_1 WHEN e, THE SYSTEM SHALL f.\n`;
    let error: unknown;
    try {
      parseRequirements(md, 'docs/requirements.md');
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(RequirementsError);
    const e = error as RequirementsError;
    expect(e.id).toBe('REQ-1.1');
    expect(e.lines).toEqual([2, 5]);
    expect(e.message).toBe(
      'docs/requirements.md: criterion ID REQ-1.1 is used twice, on line 2 and line 5. Give each criterion its own ID.',
    );
  });
});

describe('meaning words', () => {
  test('REQ-1.1 masks quotes and comparators so their words are not counted twice', () => {
    const tokens = extractMeaning('WHEN the code "STUDENT10" is used no more than 2 times, THE SYSTEM SHALL take 10% off.');
    expect(tokens).toEqual(
      expect.arrayContaining([
        { kind: 'quoted', value: 'STUDENT10' },
        { kind: 'comparator', value: 'no more than' },
        { kind: 'number', value: '2' },
        { kind: 'number', value: '10' },
        { kind: 'unit', value: 'percent' },
      ]),
    );
    expect(tokens.filter((t) => t.kind === 'negation')).toEqual([]);
    expect(tokens.filter((t) => t.kind === 'number').map((t) => t.value)).toEqual(['2', '10']);
  });
});
