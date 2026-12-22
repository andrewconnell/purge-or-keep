import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { load as yamlLoad } from 'js-yaml';

// Guard for the CI lint rule (ADR 0007): actionlint must run
// in CI, not only as `npm run lint:workflows` on a laptop. The job
// downloads a pinned actionlint release, checks its SHA-256 before
// running it, and runs the same npm script, so the flags live in one
// place. Its display name is a required check in the ruleset.

const REPO_ROOT = resolve(import.meta.dirname, '..');
const JOB_NAME = 'Lint workflows with actionlint';

interface Step {
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
}
interface Job {
  name?: string;
  env?: Record<string, string>;
  steps: Step[];
}

const wf = yamlLoad(
  readFileSync(resolve(REPO_ROOT, '.github/workflows/test-scripts.yml'), 'utf8'),
) as { jobs: Record<string, Job> };
const job = wf.jobs.actionlint;

test('test-scripts.yml has the actionlint job under its required-check name', () => {
  assert.ok(job, 'no `actionlint` job in test-scripts.yml');
  assert.equal(job.name, JOB_NAME);
});

test('the job pins an actionlint version and its SHA-256', () => {
  assert.match(job!.env?.ACTIONLINT_VERSION ?? '', /^\d+\.\d+\.\d+$/);
  assert.match(job!.env?.ACTIONLINT_SHA256 ?? '', /^[0-9a-f]{64}$/);
});

test('the job verifies the download before it runs the npm script', () => {
  const runs = job!.steps.map((s) => s.run ?? '');
  const verify = runs.findIndex((r) => r.includes('sha256sum') && r.includes('ACTIONLINT_SHA256'));
  const lint = runs.findIndex((r) => r.includes('npm run lint:workflows'));
  assert.ok(verify >= 0, 'no step checks the download with sha256sum');
  assert.ok(lint > verify, 'npm run lint:workflows must run after the checksum step');
});

test('the ruleset runbook requires the actionlint job', () => {
  const doc = readFileSync(resolve(REPO_ROOT, 'docs/build-code-release.md'), 'utf8');
  assert.ok(doc.includes(`{ "context": "${JOB_NAME}" }`), 'ruleset JSON lacks the actionlint check');
});
