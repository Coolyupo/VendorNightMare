// Packages fixtures/charts as a Helm repository. Also used by the offline self-test.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ok, run, stateDir } from './lib.mjs';

const source = fileURLToPath(new URL('../fixtures/charts', import.meta.url));

/** Returns file name -> content, including index.yaml. */
export function buildRepository() {
  const directory = mkdtempSync(join(stateDir, 'charts-'));
  const helm = args => {
    const result = run('helm', args);
    ok(result.code === 0, `helm ${args[0]}: ${result.stderr.trim()}`);
  };
  try {
    for (const name of readdirSync(source).sort()) helm(['package', join(source, name), '--destination', directory]);
    helm(['repo', 'index', directory]);
    return Object.fromEntries(readdirSync(directory).sort().map(file => [file, readFileSync(join(directory, file))]));
  } finally {
    rmSync(directory, { recursive: true });
  }
}
