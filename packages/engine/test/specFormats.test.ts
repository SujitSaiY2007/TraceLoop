// Kiro and Spec Kit write requirements in their own shapes. TraceLoop reads both
// directly, so it can be the CI check after either tool without a rewrite.

import { describe, expect, test } from 'vitest';
import { findIds, parseRequirements, runCheck } from '../src/index.js';

// Kiro: .kiro/specs/<feature>/requirements.md
const KIRO = `# Requirements Document

## Introduction

Notes app sign-in.

## Requirements

### Requirement 1

**User Story:** As a student, I want my account locked after repeated failures, so that nobody can guess my password.

#### Acceptance Criteria

1. WHEN a user fails to sign in 5 times THEN the system SHALL lock the account for 15 minutes
2. IF the account is locked THEN the system SHALL refuse sign-in with "Account locked"

### Requirement 2: Password rules

**User Story:** As a student, I want strong passwords, so that my notes stay private.

#### Acceptance Criteria

1. WHEN a user registers with a password shorter than 8 characters THEN the system SHALL reject it
   and show the minimum length
`;

// Spec Kit: specs/<feature>/spec.md
const SPEC_KIT = `# Feature Specification: Notes sign-in

## User Scenarios & Testing

1. **Given** a user with 4 failures, **When** they fail again, **Then** the account is locked.

## Requirements

### Functional Requirements

- **FR-001**: System MUST lock an account after 5 failed sign-ins in a row.
- **FR-002**: System MUST refuse sign-in to a locked account with "Account locked".

### Key Entities

- **Account**: a user's sign-in record.
`;

describe('spec formats', () => {
  test('REQ-1.1 reads a Kiro requirements.md: Requirement N, item M becomes REQ-N.M', () => {
    const doc = parseRequirements(KIRO, '.kiro/specs/sign-in/requirements.md');
    expect(doc.criteria.map((c) => [c.id, c.line])).toEqual([
      ['REQ-1.1', 15],
      ['REQ-1.2', 16],
      ['REQ-2.1', 24],
    ]);
    expect(doc.requirements.map((r) => [r.id, r.title, r.why?.slice(0, 12)])).toEqual([
      ['REQ-1', '', 'As a student'],
      ['REQ-2', 'Password rules', 'As a student'],
    ]);
    // A criterion that runs onto the next line keeps its whole wording.
    expect(doc.criteria[2]!.text).toBe('WHEN a user registers with a password shorter than 8 characters THEN the system SHALL reject it and show the minimum length');
    expect(doc.criteria[0]!.meaning).toContainEqual({ kind: 'number', value: '5' });
  });

  test('REQ-1.1 reads Spec Kit functional requirements (FR-001), not its scenarios or entities', () => {
    const doc = parseRequirements(SPEC_KIT, 'specs/001-sign-in/spec.md');
    expect(doc.criteria.map((c) => c.id)).toEqual(['FR-001', 'FR-002']);
    expect(doc.requirements).toEqual([expect.objectContaining({ id: 'FR', title: 'Functional Requirements', criteria: expect.arrayContaining([expect.objectContaining({ id: 'FR-001' })]) })]);
  });

  test('REQ-1.4 links tests to Spec Kit IDs written with or without leading zeros', () => {
    const known = new Set(['FR-001', 'FR-002']);
    expect(findIds('FR-001 locks after 5 failures', ['FR'], known)).toEqual(['FR-001']);
    expect(findIds('test_fr_2_refuses_locked', ['FR'], known)).toEqual(['FR-002']);
    expect(findIds('FR-1 and FR-002 together', ['FR'], known)).toEqual(['FR-001', 'FR-002']);
    expect(findIds('FR-003 is not a criterion', ['FR'], known)).toEqual([]);
  });

  test('REQ-2.1 a Kiro spec runs end to end: linked tests verify its criteria', () => {
    const tests = `test('REQ-1.1 locks after 5 failures', () => { expect(lockAfter(5)).toBe(true); });
test('REQ-2.1 rejects a 7 character password', () => { expect(() => register('1234567')).toThrow('at least 8'); });
`;
    const junit = `<testsuites><testsuite name="t.test.ts">
<testcase classname="t.test.ts" name="REQ-1.1 locks after 5 failures"/>
<testcase classname="t.test.ts" name="REQ-2.1 rejects a 7 character password"/>
</testsuite></testsuites>`;
    const r = runCheck({ requirements: { path: '.kiro/specs/sign-in/requirements.md', text: KIRO }, junit: [{ path: 'j', text: junit }], readFile: (p) => (p === 't.test.ts' ? tests : undefined) });
    expect(r.criteria.map((c) => [c.id, c.status])).toEqual([
      ['REQ-1.1', 'verified'],
      ['REQ-1.2', 'untested'],
      ['REQ-2.1', 'verified'],
    ]);
  });
});
