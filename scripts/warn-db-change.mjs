#!/usr/bin/env node
// Says on the release page when the database needs a person: the "Apply DB migrations"
// step did not succeed, or the release carries a new migration file. It only warns: it
// never fails the release and never touches the database.
//
// Env: MIGRATE_OUTCOME (the step's outcome), BEFORE and AFTER (the push's two commits).

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = 'packages/db/migrations';

/** @param {{ outcome: string, added: string[] | null }} r - added is null when it could not be listed. */
export function warnings({ outcome, added }) {
  const said = [];
  if (outcome === 'failure') {
    said.push(
      'The database update step FAILED. The release went out anyway. Any new database change has NOT been applied by this release: someone must check it and apply it by hand.',
    );
  }
  if (added?.length) {
    said.push(
      `This release has new database change files: ${added.join(', ')}. Check that each one is applied to the live database.`,
    );
  }
  if (added === null) {
    said.push('Could not tell whether this release has a new database change file. Check by hand.');
  }
  return said;
}

function addedFiles(before, after) {
  if (!/^[0-9a-f]{40}$/.test(before ?? '') || /^0+$/.test(before)) return null;
  try {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      git('cat-file', '-e', `${before}^{commit}`);
    } catch {
      git('fetch', '--no-tags', '--depth=1', 'origin', before);
    }
    return git('diff', '--name-only', '--no-renames', '--diff-filter=A', before, after, '--', DIR)
      .split('\n')
      .filter((f) => f.endsWith('.sql'))
      .map((f) => f.slice(DIR.length + 1));
  } catch {
    return null;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { MIGRATE_OUTCOME = '', BEFORE, AFTER = 'HEAD', GITHUB_STEP_SUMMARY } = process.env;
  // A run started by hand has no earlier commit to compare with.
  const added = BEFORE ? addedFiles(BEFORE, AFTER) : [];
  for (const line of warnings({ outcome: MIGRATE_OUTCOME, added })) {
    console.log(`::warning title=Database needs a person::${line}`);
    if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `**Database needs a person.** ${line}\n\n`);
  }
}
