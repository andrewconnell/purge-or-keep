import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { load as yamlLoad } from 'js-yaml';

// The Action's metadata and its code must agree: GitHub passes only the
// inputs action.yml declares, so an input the code reads but action.yml
// lacks is silently empty, and one action.yml declares but the code
// never reads misleads every consumer.

const REPO_ROOT = resolve(import.meta.dirname, '..');

interface ActionYml {
  inputs: Record<string, { required?: boolean; default?: string }>;
  outputs: Record<string, unknown>;
  runs: { using: string; main: string };
}

const action = yamlLoad(readFileSync(join(REPO_ROOT, 'action.yml'), 'utf8')) as ActionYml;
const source = readFileSync(join(REPO_ROOT, 'src', 'run.ts'), 'utf8');
const read = (pattern: RegExp) => [...new Set([...source.matchAll(pattern)].map((m) => m[1]!))].sort();

test('action.yml declares exactly the inputs the Action reads', () => {
  assert.deepEqual(Object.keys(action.inputs).sort(), read(/input\((?:deps\.)?env, '([a-z-]+)'\)/g));
});

test('action.yml declares exactly the outputs the Action writes', () => {
  assert.deepEqual(Object.keys(action.outputs).sort(), read(/output\('([a-z-]+)'/g));
});

test('the Action runs the committed bundle on node24', () => {
  assert.equal(action.runs.using, 'node24');
  assert.equal(action.runs.main, 'dist/index.js');
  assert.ok(existsSync(join(REPO_ROOT, action.runs.main)), `${action.runs.main} is not built: run npm run build`);
});

test('action.yml has the documented defaults', () => {
  const defaults = Object.fromEntries(Object.entries(action.inputs).map(([name, i]) => [name, i.default]));
  assert.deepEqual(defaults, {
    'zone-id': undefined,
    'api-token': undefined,
    'base-urls': undefined,
    'hugo-logs': '',
    'changed-files': '',
    'query-strings': '',
    'index-document': 'index.html',
    'max-urls': '1500',
    'batch-size': '100',
    'purge-everything': 'false',
    'dry-run': 'false',
  });
});
