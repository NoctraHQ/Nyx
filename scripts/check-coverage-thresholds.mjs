#!/usr/bin/env node
// Advisory check of the PROPOSED coverage thresholds (issue #88,
// docs/testing-checklist.md section 30). It only reads coverage/coverage-summary.json,
// so it adds no dependency. It is NOT wired into CI or `npm test`: enforcement
// needs maintainer approval. Exit code 1 means a proposed floor is missed.
//
//   npm install --no-save @vitest/coverage-v8@3.2.7
//   npx vitest run --coverage ... (see section 30)
//   node scripts/check-coverage-thresholds.mjs [path/to/coverage-summary.json]
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const summaryPath = resolve(process.argv[2] ?? "coverage/coverage-summary.json");
let summary;
try {
  summary = JSON.parse(readFileSync(summaryPath, "utf8"));
} catch {
  console.error(
    `Cannot read ${summaryPath}. Run the coverage command in docs/testing-checklist.md section 30 first.`
  );
  process.exit(2);
}

const root = `${process.cwd()}/`;
const files = Object.entries(summary)
  .filter(([key]) => key !== "total")
  .map(([key, value]) => [key.replace(root, ""), value]);

// Per-file floors for the critical modules (statements %, branches %).
const CRITICAL = {
  "lib/env.ts": [95, 90],
  "lib/stellar/validation.ts": [95, 90],
  "lib/stellar/payments.ts": [95, 90],
  "lib/stellar/retry.ts": [95, 90],
  "lib/stellar/account.ts": [95, 90],
  "lib/stellar/trustlines.ts": [95, 90],
  "lib/wallet/wallet.ts": [95, 90],
  "lib/wallet/keystore.ts": [95, 90],
  "lib/wallet/session.ts": [95, 90],
  "lib/wallet/storage.ts": [95, 80], // branches: follow-up F1 in docs/test-quality-audit.md
};

// Per-module floors for everything else (aggregated over the module's files).
const MODULES = [
  {
    name: "other lib/",
    match: (f) => f.startsWith("lib/") && !(f in CRITICAL),
    floor: [85, 80],
  },
  { name: "components/", match: (f) => f.startsWith("components/"), floor: [55, 50] },
];

const out = (text) => process.stdout.write(`${text}\n`);
const pct = (covered, total) => (total === 0 ? 100 : (100 * covered) / total);
const failures = [];
const report = (label, [s, b], [fs, fb]) => {
  const ok = s >= fs && b >= fb;
  out(
    `${ok ? "ok  " : "FAIL"} ${label}: statements ${s.toFixed(1)}% (floor ${fs}), branches ${b.toFixed(1)}% (floor ${fb})`
  );
  if (!ok) failures.push(label);
};

for (const [file, [fs, fb]] of Object.entries(CRITICAL)) {
  const entry = files.find(([name]) => name === file);
  if (!entry) {
    out(`FAIL ${file}: missing from the coverage report`);
    failures.push(file);
    continue;
  }
  report(file, [entry[1].statements.pct, entry[1].branches.pct], [fs, fb]);
}
for (const { name, match, floor } of MODULES) {
  const group = files.filter(([file]) => match(file)).map(([, v]) => v);
  const sum = (kind, key) => group.reduce((n, v) => n + v[kind][key], 0);
  report(
    name,
    [
      pct(sum("statements", "covered"), sum("statements", "total")),
      pct(sum("branches", "covered"), sum("branches", "total")),
    ],
    floor
  );
}
if (failures.length > 0) {
  out(`\n${failures.length} proposed floor(s) missed (advisory only).`);
  process.exit(1);
}
out("\nAll proposed floors met (advisory only).");
