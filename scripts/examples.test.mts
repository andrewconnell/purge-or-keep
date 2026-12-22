import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { load as yamlLoad } from 'js-yaml';

// The workflows in examples/ are what people copy, and the README shows
// them. An example that skips the purge after a failed deploy, passes an
// input the Action does not read, or drifts from the README leaves a
// stranger with stale pages.

const REPO_ROOT = resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(join(REPO_ROOT, file), 'utf8');

const ACTION = 'andrewconnell/purge-or-keep@';
const PURGE_IF = "always() && steps.deploy.outcome != 'skipped'";
const PURGE_JOB_IF = "always() && needs.deploy.outputs.deploy-started == 'true'";

interface Step {
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  'continue-on-error'?: boolean;
}

interface Job {
  needs?: string;
  if?: string;
  outputs?: Record<string, string>;
  steps: Step[];
}

const EXAMPLES = readdirSync(join(REPO_ROOT, 'examples'))
  .filter((f) => /\.ya?ml$/.test(f))
  .sort();
const HUGO_EXAMPLES = ['hugo-two-jobs.yml', 'hugo.yml'];

const jobsOf = (file: string): Record<string, Job> =>
  (yamlLoad(read(`examples/${file}`)) as { jobs: Record<string, Job> }).jobs;
const stepsOf = (file: string): Step[] => Object.values(jobsOf(file)).flatMap((job) => job.steps);
const isPurge = (step: Step) => step.uses?.startsWith(ACTION) === true;

const indentOf = (line: string) => line.length - line.trimStart().length;

/** The line at `start` and every deeper line after it, moved to column 0. */
function blockAt(lines: string[], start: number): string[] {
  const indent = indentOf(lines[start]!);
  let end = start + 1;
  while (end < lines.length && (lines[end]!.trim() === '' || indentOf(lines[end]!) > indent)) end++;
  while (lines[end - 1]!.trim() === '') end--;
  return lines.slice(start, end).map((line) => line.slice(indent));
}

/** The source text of every step, in the order `stepsOf` gives them. */
function stepSources(file: string): string[][] {
  const lines = read(`examples/${file}`).split('\n');
  const sources: string[][] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.trim() !== 'steps:') continue;
    const item = indentOf(lines[i + 1]!);
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j]!.trim() === '') continue;
      if (indentOf(lines[j]!) < item) break;
      if (indentOf(lines[j]!) === item && lines[j]!.trim().startsWith('- ')) sources.push(blockAt(lines, j));
    }
  }
  return sources;
}

/** The lines of each fenced code block in the README. */
function readmeBlocks(): string[][] {
  return [...read('README.md').matchAll(/^([ \t]*)```[^\n]*\n([\s\S]*?)^\1```$/gm)].map((m) => m[2]!.split('\n'));
}

/**
 * Where `block` sits in `lines`, at any one indent, as the line after it
 * and that indent; null when it is not there.
 */
function find(lines: string[], block: string[]): { end: number; indent: string } | null {
  for (let i = 0; i < lines.length; i++) {
    const indent = ' '.repeat(Math.max(0, indentOf(lines[i]!) - indentOf(block[0]!)));
    const same = (line: string, j: number) =>
      line === '' ? (lines[i + j] ?? 'x').trim() === '' : lines[i + j] === indent + line;
    if (block.every(same)) return { end: i + block.length, indent };
  }
  return null;
}

const inReadme = (block: string[]) => readmeBlocks().some((lines) => find(lines, block) !== null);

/** The dry-run-then-deploy shell the Hugo tests run. */
function deployShell(): string {
  const m = /const DEPLOY_SHELL = String\.raw`([\s\S]*?)`;/.exec(read('test/hugo/deploy.test.ts'));
  assert.ok(m, 'test/hugo/deploy.test.ts has no DEPLOY_SHELL');
  return m[1]!;
}

const DEPLOY_CALL = /^deploy [\w-]+ (?:-1|\d+)$/;

test('there are the three examples', () => {
  assert.deepEqual(EXAMPLES, ['changed-files.yml', 'hugo-two-jobs.yml', 'hugo.yml']);
});

for (const file of EXAMPLES) {
  test(`${file}: the purge runs whenever the deploy step started`, () => {
    const jobs = jobsOf(file);
    assert.equal(stepsOf(file).filter((s) => s.id === 'deploy').length, 1);
    assert.equal(stepsOf(file).filter(isPurge).length, 1);
    const [name, job] = Object.entries(jobs).find(([, j]) => j.steps.some(isPurge))!;
    if (job.steps.some((s) => s.id === 'deploy')) {
      const at = (predicate: (s: Step) => boolean) => job.steps.findIndex(predicate);
      assert.ok(at(isPurge) > at((s) => s.id === 'deploy'), 'the purge step comes before the deploy step');
      assert.equal(job.steps.find(isPurge)!.if, PURGE_IF);
    } else {
      // a purge in its own job learns from an output set before the deploy
      assert.equal(name, 'purge');
      assert.equal(job.needs, 'deploy');
      assert.equal(job.if, PURGE_JOB_IF);
      const deploy = jobs['deploy']!;
      assert.equal(deploy.outputs?.['deploy-started'], '${{ steps.started.outputs.deploy-started }}');
      const marker = deploy.steps[deploy.steps.findIndex((s) => s.id === 'deploy') - 1]!;
      assert.equal(marker.id, 'started');
      assert.match(marker.run!, /echo "deploy-started=true" >> "\$GITHUB_OUTPUT"/);
      // a missing artifact must reach the purge, which then purges everything
      const download = job.steps.find((s) => s.uses?.startsWith('actions/download-artifact@'))!;
      assert.equal(download['continue-on-error'], true);
    }
  });

  test(`${file}: passes only inputs action.yml declares, and sets query-strings`, () => {
    const { inputs } = yamlLoad(read('action.yml')) as { inputs: Record<string, unknown> };
    const given = stepsOf(file).find(isPurge)!.with!;
    assert.deepEqual(
      Object.keys(given).filter((name) => !(name in inputs)),
      [],
    );
    assert.match(String(given['query-strings']), /^(?:ignored|varied)$/);
  });

  test(`${file}: two deploys never run at once`, () => {
    const { concurrency } = yamlLoad(read(`examples/${file}`)) as {
      concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
    };
    assert.ok(concurrency?.group, 'no concurrency group');
    assert.equal(concurrency['cancel-in-progress'], false);
  });

  test(`${file}: other actions are pinned to a commit SHA`, () => {
    const loose = read(`examples/${file}`)
      .split('\n')
      .filter((line) => /^\s*(?:-\s+)?uses:/.test(line) && !line.includes(ACTION))
      .filter((line) => !/uses: [\w./-]+@[0-9a-f]{40} # v\d[\w.-]*$/.test(line));
    assert.deepEqual(loose, []);
  });

  test(`${file}: the README shows its deploy and purge steps verbatim`, () => {
    const steps = stepsOf(file);
    const sources = stepSources(file);
    assert.equal(sources.length, steps.length, 'could not split the file into steps');
    const shown = sources.filter((_, i) => {
      const s = steps[i]!;
      return s.id === 'started' || s.id === 'deploy' || isPurge(s) || s.uses?.includes('-artifact@');
    });
    assert.ok(shown.length >= 2);
    for (const source of shown) assert.ok(inReadme(source), `not in the README:\n${source.join('\n')}`);

    // what joins the two jobs
    const lines = read(`examples/${file}`).split('\n');
    for (const [i, line] of lines.entries()) {
      if (line === '  purge:' || line === '    outputs:') {
        const source = blockAt(lines, i);
        assert.ok(inReadme(source), `not in the README:\n${source.join('\n')}`);
      }
    }
  });
}

test('changed-files.yml: a deploy that did not succeed purges everything', () => {
  const given = stepsOf('changed-files.yml').find(isPurge)!.with!;
  assert.equal(given['purge-everything'], "${{ steps.deploy.outcome != 'success' }}");
});

test('hugo-two-jobs.yml: the logs are kept whenever the deploy step started', () => {
  const uploads = stepsOf('hugo-two-jobs.yml').filter((s) => s.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0]!.if, PURGE_IF);
});

const gnuRsync = spawnSync('rsync', ['--version'], { encoding: 'utf8' }).stdout?.startsWith('rsync ') === true;
const NO_GNU_RSYNC = 'needs GNU rsync on PATH (the openrsync macOS ships does not list deleted files)';
// CI must run the rsync tests, so there a missing GNU rsync fails them
const rsyncTest = { skip: !gnuRsync && process.env['CI'] !== 'true' ? NO_GNU_RSYNC : false };

/** Two local folders, and the changed-files example's deploy step run between them. */
function rsyncDeploy() {
  const root = mkdtempSync(join(tmpdir(), 'purge-or-keep-rsync-'));
  const source = join(root, 'public');
  const list = join(root, 'changed-files.txt');
  mkdirSync(source);
  const script = stepsOf('changed-files.yml').find((s) => s.id === 'deploy')!.run!;
  return {
    write(file: string, text: string): void {
      mkdirSync(dirname(join(source, file)), { recursive: true });
      writeFileSync(join(source, file), text);
    },
    link(name: string, target: string): void {
      rmSync(join(source, name), { force: true });
      symlinkSync(target, join(source, name));
    },
    remove: (file: string) => rmSync(join(source, file), { recursive: true }),
    deploy() {
      // as GitHub runs a `run:` block
      const result = spawnSync('bash', ['-e', '-c', script], {
        encoding: 'utf8',
        env: {
          PATH: process.env['PATH'],
          SOURCE: `${source}/`,
          DESTINATION: `${join(root, 'server')}/`,
          CHANGED_FILES: list,
        },
      });
      const lines = () => readFileSync(list, 'utf8').split('\n').filter(Boolean).sort();
      return { status: result.status, output: result.stdout + result.stderr, lines };
    },
    clean: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('changed-files.yml: rsync lists every added, changed and deleted path', rsyncTest, (t) => {
  assert.ok(gnuRsync, NO_GNU_RSYNC);
  const site = rsyncDeploy();
  t.after(site.clean);
  site.write('index.html', 'home');
  site.write('blog/index.html', 'post');
  site.write('old/index.html', 'gone');
  site.write('v1/index.html', 'version 1');
  site.write('v2/index.html', 'version 2');
  site.write('v2/page.html', 'version 2');
  site.link('latest', 'v1');
  site.link('home.html', 'index.html');
  assert.equal(site.deploy().status, 0);

  site.write('blog/index.html', 'post, edited');
  site.write('blog/my new page.html', 'new');
  site.remove('old');
  const second = site.deploy();
  assert.equal(second.status, 0, second.output);
  assert.deepEqual(second.lines(), ['blog/index.html', 'blog/my new page.html', 'old/', 'old/index.html']);

  // a link is served as what it points to, so that is what is listed
  site.link('latest', 'v2');
  const repointed = site.deploy();
  assert.equal(repointed.status, 0, repointed.output);
  assert.deepEqual(repointed.lines(), ['latest/index.html', 'latest/page.html']);

  site.write('index.html', 'home, edited');
  site.write('v2/index.html', 'version 2, edited');
  const behind = site.deploy();
  assert.equal(behind.status, 0, behind.output);
  assert.deepEqual(behind.lines(), ['home.html', 'index.html', 'latest/index.html', 'v2/index.html']);
});

test('changed-files.yml: a broken link fails the deploy step', rsyncTest, (t) => {
  assert.ok(gnuRsync, NO_GNU_RSYNC);
  const site = rsyncDeploy();
  t.after(site.clean);
  site.write('index.html', 'home');
  site.link('dangling', 'nowhere');
  const result = site.deploy();
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /symlink has no referent/);
});

test('the Hugo examples run the shell the Hugo tests run', () => {
  const shell = deployShell();
  for (const file of HUGO_EXAMPLES) {
    const run = stepsOf(file).find((s) => s.id === 'deploy')!.run!;
    assert.ok(run.startsWith(shell), `${file}: the deploy shell differs from DEPLOY_SHELL`);
    const calls = run.slice(shell.length).trimEnd().split('\n');
    for (const call of calls) assert.match(call, DEPLOY_CALL, file);
  }
});

test('the README deploy shell is the one the Hugo tests run', () => {
  const shell = deployShell().trimEnd().split('\n');
  const blocks = readmeBlocks().filter((lines) => lines.some((l) => l.includes('deploy() {')));
  assert.ok(blocks.length > 0, 'the README shows no deploy shell');
  for (const lines of blocks) {
    const found = find(lines, shell);
    assert.ok(found, 'a README deploy shell differs from DEPLOY_SHELL');
    assert.match(lines[found.end]!.slice(found.indent.length), DEPLOY_CALL);
  }
});

test("the README has the section the Action's warning links to", () => {
  assert.match(read('src/run.ts'), /purge-or-keep#query-strings'/);
  assert.match(read('README.md'), /^## Query strings$/m);
});
