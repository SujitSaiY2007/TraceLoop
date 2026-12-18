// Reads requirements.md: one requirement per ## heading, one criterion per bullet,
// each bullet starting with its ID (REQ-1.1). Continuation lines that are indented
// belong to the bullet above.

import { canonicalId, parentId } from './ids.js';
import { extractMeaning } from './meaning.js';
import type { Criterion, Requirement, RequirementsDoc } from './types.js';

export class RequirementsError extends Error {
  constructor(
    message: string,
    readonly id: string,
    readonly lines: number[],
  ) {
    super(message);
    this.name = 'RequirementsError';
  }
}

const HEADING = /^#{2,3}\s+(?:\*\*)?([A-Za-z][A-Za-z0-9]*[-_]\d+(?:[._]\d+)*)(?:\*\*)?[:.]?\s*(.*)$/;
const BULLET = /^(\s*)[-*+]\s+(?:\[[ xX]\]\s+)?(?:\*\*)?([A-Za-z][A-Za-z0-9]*[-_]\d+(?:[._]\d+)+|[A-Z]{2,}[-_]\d{1,4})(?:\*\*)?[:.)]?\s+(.+)$/;
// Kiro (.kiro/specs/<feature>/requirements.md): "### Requirement 2", then numbered
// acceptance criteria. Criterion 3 of Requirement 2 becomes REQ-2.3.
const KIRO_HEADING = /^#{2,4}\s+(?:\*\*)?Requirement\s+(\d+)(?:\*\*)?\s*[:.\-–]?\s*(.*)$/i;
const KIRO_CRITERION = /^(\s*)(\d+)[.)]\s+(.+)$/;
const KIRO_STORY = /^\s*(?:\*\*)?User Story:?(?:\*\*)?:?\s*(.+)$/i;
const SUBHEADING_KEEPS_REQUIREMENT = /^#{3,6}\s+(?:\*\*)?(Acceptance Criteria|User Story)\b/i;
const WHY = /^\s*(?:\*\*)?why(?:\*\*)?\s*:\s*(.+)$/i;

export function parseRequirements(markdown: string, file = 'requirements.md'): RequirementsDoc {
  const lines = markdown.split(/\r?\n/);
  const requirements: Requirement[] = [];
  const criteria: Criterion[] = [];
  const seen = new Map<string, number>();
  let current: Requirement | undefined;
  let open: { criterion: Criterion; indent: number } | undefined;
  let inFence = false;
  /** Inside a Kiro "Requirement N" section. */
  let kiro: Requirement | undefined;
  /** The last plain heading, used to title Spec Kit groups (FR-001 under "Functional Requirements"). */
  let lastHeading = '';

  const finish = () => {
    if (open) {
      open.criterion.text = open.criterion.text.replace(/\s+/g, ' ').trim();
      open.criterion.meaning = extractMeaning(open.criterion.text);
      open = undefined;
    }
  };

  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    if (/^\s*(```|~~~)/.test(raw)) {
      finish();
      inFence = !inFence;
      return;
    }
    if (inFence) return;

    const kiroHeading = KIRO_HEADING.exec(raw);
    if (kiroHeading && !HEADING.test(raw)) {
      finish();
      kiro = { id: `REQ-${kiroHeading[1]}`, title: kiroHeading[2]!.replace(/\*\*/g, '').trim(), line: lineNo, criteria: [] };
      requirements.push(kiro);
      current = kiro;
      return;
    }
    if (kiro && SUBHEADING_KEEPS_REQUIREMENT.test(raw)) {
      finish();
      return;
    }
    if (kiro) {
      const story = KIRO_STORY.exec(raw);
      if (story && kiro.why === undefined) {
        finish();
        kiro.why = story[1]!.trim();
        return;
      }
      const item = KIRO_CRITERION.exec(raw);
      if (item && !/^#/.test(raw)) {
        finish();
        const id = `${kiro.id}.${item[2]}`;
        const first = seen.get(id);
        if (first !== undefined) {
          throw new RequirementsError(`${file}: criterion ${id} (Requirement ${kiro.id.slice(4)}, item ${item[2]}) is used twice, on line ${first} and line ${lineNo}.`, id, [first, lineNo]);
        }
        seen.set(id, lineNo);
        const criterion: Criterion = { id, requirementId: kiro.id, text: item[3]!, line: lineNo, meaning: [] };
        kiro.criteria.push(criterion);
        criteria.push(criterion);
        open = { criterion, indent: item[1]!.length };
        return;
      }
    }

    const heading = HEADING.exec(raw);
    if (heading) {
      finish();
      kiro = undefined;
      current = {
        id: canonicalId(heading[1]!) ?? heading[1]!,
        title: heading[2]!.trim(),
        line: lineNo,
        criteria: [],
      };
      requirements.push(current);
      return;
    }
    if (/^#{1,6}\s/.test(raw)) {
      finish();
      current = undefined;
      kiro = undefined;
      lastHeading = raw.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim();
      return;
    }

    const bullet = BULLET.exec(raw);
    if (bullet) {
      finish();
      const id = canonicalId(bullet[2]!)!;
      const first = seen.get(id);
      if (first !== undefined) {
        throw new RequirementsError(
          `${file}: criterion ID ${id} is used twice, on line ${first} and line ${lineNo}. Give each criterion its own ID.`,
          id,
          [first, lineNo],
        );
      }
      seen.set(id, lineNo);
      // Spec Kit's FR-001 has no requirement part: group such IDs by prefix under the heading above them.
      const single = !/[._]/.test(id.slice(id.indexOf('-') + 1));
      const requirementId = current?.id ?? (single ? id.slice(0, id.indexOf('-')) : parentId(id));
      if (!current || current.id !== requirementId) {
        // A bullet outside its requirement's heading still counts; group it by its own prefix.
        current = requirements.find((r) => r.id === requirementId);
        if (!current) {
          current = { id: requirementId, title: single ? lastHeading : '', line: lineNo, criteria: [] };
          requirements.push(current);
        }
      }
      const criterion: Criterion = { id, requirementId: current.id, text: bullet[3]!, line: lineNo, meaning: [] };
      current.criteria.push(criterion);
      criteria.push(criterion);
      open = { criterion, indent: bullet[1]!.length };
      return;
    }

    if (open && raw.trim() !== '' && /^\s+/.test(raw) && !/^\s*[-*+]\s/.test(raw)) {
      const indent = /^(\s*)/.exec(raw)![1]!.length;
      if (indent > open.indent) {
        open.criterion.text += ` ${raw.trim()}`;
        return;
      }
    }
    finish();

    const why = WHY.exec(raw);
    if (why && current && current.why === undefined && current.criteria.length === 0) {
      current.why = why[1]!.trim();
    }
  });
  finish();

  return { file, requirements: requirements.filter((r) => r.criteria.length > 0), criteria };
}

/** The ID prefixes used in a requirements file, for example ["REQ"]. */
export function idPrefixes(doc: RequirementsDoc): Set<string> {
  return new Set(doc.criteria.map((c) => c.id.slice(0, c.id.indexOf('-'))));
}
