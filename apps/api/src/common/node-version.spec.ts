import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nodeProblem } from './node-version';

describe('nodeProblem', () => {
  it('names versions with known holes, and lines without fixes', () => {
    for (const v of ['24.9.0', '24.22.3', '22.23.5', '26.13.1'])
      expect(nodeProblem(v)).toMatch(/known vulnerabilities/);
    for (const v of ['20.20.0', '23.1.0', '25.9.0'])
      expect(nodeProblem(v)).toMatch(/no security fixes/);
  });

  it('is content with fixed and newer versions', () => {
    for (const v of ['24.24.0', '24.24.1', '24.30.0', '26.15.0', '27.0.0'])
      expect(nodeProblem(v)).toBeNull();
  });

  it('agrees with the version the project asks for', () => {
    const root = join(__dirname, '../../../..');
    const pinned = readFileSync(join(root, '.nvmrc'), 'utf8').trim();
    expect(nodeProblem(pinned)).toBeNull();
    const { engines } = JSON.parse(
      readFileSync(join(__dirname, '../../package.json'), 'utf8'),
    ) as { engines: { node: string } };
    expect(engines.node).toBe(`>=${pinned}`);
  });
});
