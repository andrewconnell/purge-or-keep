/** The action's entry point, bundled into dist/index.js. */
import { crashFallback, run, type RunDeps, writeOutputs } from './run.ts';

const deps: RunDeps = {
  env: process.env,
  fetch: (url, init) => fetch(url, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log: (line) => console.log(line),
};

const result = await run(deps).catch((error: unknown) => crashFallback(deps, error));
writeOutputs(result, process.env);
process.exitCode = result.exitCode;
