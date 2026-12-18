// `traceloop new <dir>`: a tiny TypeScript + Vitest project that already has one
// promise, the test that proves it, and TraceLoop wired in.

import type { PlannedFile } from './plan.js';

export function starterProject(name: string): PlannedFile[] {
  const pkg = {
    name,
    version: '0.1.0',
    private: true,
    type: 'module',
    scripts: {
      test: 'vitest run',
      mutation: 'stryker run',
    },
    devDependencies: {
      '@stryker-mutator/core': '^10.1.1',
      '@stryker-mutator/vitest-runner': '^10.1.1',
      typescript: '^6.0.3',
      vitest: '^5.1.2',
    },
  };
  return [
    { path: 'package.json', content: `${JSON.stringify(pkg, null, 2)}\n` },
    {
      path: 'tsconfig.json',
      content: `${JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            strict: true,
            noEmit: true,
            skipLibCheck: true,
          },
          include: ['src', 'test'],
        },
        null,
        2,
      )}\n`,
    },
    {
      path: 'src/discount.ts',
      content: `/** Price after a percentage discount, in whole cents. Rejects discounts outside 0-100. */
export function applyDiscount(priceCents: number, percent: number): number {
  if (percent < 0 || percent > 100) throw new RangeError('Discount must be between 0 and 100');
  return Math.round(priceCents * (1 - percent / 100));
}
`,
    },
    {
      path: 'test/discount.test.ts',
      content: `import { expect, test } from 'vitest';
import { applyDiscount } from '../src/discount.js';

test('REQ-1.1 a 10% discount takes 10% off the price', () => {
  expect(applyDiscount(1000, 10)).toBe(900);
  expect(applyDiscount(999, 10)).toBe(899);
});

test('REQ-1.2 a discount above 100% is rejected', () => {
  expect(() => applyDiscount(1000, 101)).toThrow('Discount must be between 0 and 100');
  expect(() => applyDiscount(1000, -1)).toThrow('Discount must be between 0 and 100');
  expect(() => applyDiscount(1000, 100)).not.toThrow();
  expect(() => applyDiscount(1000, 0)).not.toThrow();
});
`,
    },
    {
      path: 'requirements.md',
      content: `# ${name} requirements

TraceLoop reads this file. Every acceptance criterion has an ID, and each test
that proves a criterion puts that ID in its name (see test/discount.test.ts).

## REQ-1 Discounts
Why: shoppers must always pay the advertised discounted price, never less than zero.

- REQ-1.1 WHEN a discount of N percent is applied, THE SYSTEM SHALL take N percent off the price, rounded to the nearest cent.
- REQ-1.2 WHEN a discount above 100 percent is applied, THE SYSTEM SHALL reject it with the message "Discount must be between 0 and 100".
`,
    },
    { path: '.gitignore', content: 'node_modules/\nreports/\n.stryker-tmp/\n' },
    {
      path: 'README.md',
      content: `# ${name}

Checked by [TraceLoop](https://github.com/SujitSaiY2007/TraceLoop): every promise in
[requirements.md](requirements.md) must be proven by passing tests that really check it.

    npm install
    npm test
`,
    },
  ];
}
