// Criterion IDs: REQ-4.1 is canonical; REQ_4_1, req-4.1 and req_4_1 mean the same.

const ID_SHAPE = /^([A-Za-z][A-Za-z0-9]*)[-_](\d+(?:[._]\d+)*)$/;

/** Canonical form of an ID, or undefined when the text is not an ID. */
export function canonicalId(raw: string): string | undefined {
  const m = ID_SHAPE.exec(raw.trim());
  if (!m) return undefined;
  return `${m[1]!.toUpperCase()}-${m[2]!.replace(/_/g, '.')}`;
}

/** The requirement that holds a criterion: REQ-2.1 → REQ-2. */
export function parentId(id: string): string {
  const dot = id.lastIndexOf('.');
  return dot === -1 ? id : id.slice(0, dot);
}

function numberKey(id: string): string {
  const dash = id.indexOf('-');
  return `${id.slice(0, dash).toUpperCase()}-${id.slice(dash + 1).split('.').map((p) => String(Number(p))).join('.')}`;
}

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Find every criterion ID in a test or class name. Prefixes are matched without
 * case (pytest names are often lower case) and both separators are accepted.
 * When a name runs on into digits ("REQ_3_2_10_items"), the longest prefix that
 * is a known criterion wins.
 */
export function findIds(text: string, prefixes: Iterable<string>, known: ReadonlySet<string>): string[] {
  const list = [...prefixes];
  if (list.length === 0) return [];
  const re = new RegExp(`(?:(?<![A-Za-z0-9])|(?<=[Tt]est))(${list.map(escapeRe).join('|')})[-_](\\d+(?:[._]\\d+)*)(?![0-9])`, 'gi');
  // Leading zeros do not matter: FR-1, FR-001 and fr_001 name the same criterion.
  const byNumbers = new Map<string, string>();
  for (const k of known) byNumbers.set(numberKey(k), k);
  const found: string[] = [];
  for (const m of text.matchAll(re)) {
    const parts = m[2]!.split(/[._]/);
    for (let n = parts.length; n >= 1; n--) {
      const id = byNumbers.get(numberKey(`${m[1]!.toUpperCase()}-${parts.slice(0, n).join('.')}`));
      if (id) {
        if (!found.includes(id)) found.push(id);
        break;
      }
    }
  }
  return found;
}
