import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { load as yamlLoad } from 'js-yaml';

// A `run:` step with no `shell:` runs as `bash -e {0}`, which has no
// pipefail: piping a scan through `tee` would swallow the script's
// exit 1 (bad sitemap, non-JSON scanner output) and turn the run
// green. Only an explicit `shell: bash` adds `-o pipefail`, and
// actionlint does not flag its absence.

const WORKFLOW = resolve(import.meta.dirname, '../../../.github/workflows/site-agent-checks.yml');

interface Step {
  name?: string;
  run?: unknown;
  shell?: string;
}
interface Job {
  defaults?: { run?: { shell?: string } };
  steps?: Step[];
}
interface Workflow {
  defaults?: { run?: { shell?: string } };
  jobs: Record<string, Job>;
}

const wf = yamlLoad(readFileSync(WORKFLOW, 'utf8')) as Workflow;

test('every piped run step declares shell: bash so pipefail applies', () => {
  const piped = Object.values(wf.jobs).flatMap((job) =>
    (job.steps ?? [])
      .filter((step) => typeof step.run === 'string' && /\|\s*tee\b/.test(step.run))
      .map((step) => ({ step, shell: step.shell ?? job.defaults?.run?.shell ?? wf.defaults?.run?.shell })),
  );
  assert.equal(piped.length, 2, 'expected both scan steps to pipe through tee');
  for (const { step, shell } of piped) {
    assert.equal(shell, 'bash', `step "${step.name}" needs shell: bash`);
  }
});

test('each scan runs its own script', () => {
  const runs = Object.values(wf.jobs)
    .flatMap((job) => job.steps ?? [])
    .map((step) => (typeof step.run === 'string' ? step.run : ''));
  for (const script of ['verify-agent-readiness.sh', 'verify-agent-friendly-docs.sh']) {
    assert.ok(runs.some((r) => r.includes(`bash site/scripts/${script}`)), `no step runs ${script}`);
  }
});
