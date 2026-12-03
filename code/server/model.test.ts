import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { verifyModel } from './model';

it('only accepts a regular model file matching the expected SHA-256', async () => {
  const root = await mkdtemp(join(tmpdir(), 'katago-model-'));
  const path = join(root, 'model.bin.gz');
  const data = 'test model bytes';
  const sha = createHash('sha256').update(data).digest('hex');
  const { signal } = new AbortController();
  try {
    await writeFile(path, data);
    await expect(verifyModel(path, sha.toUpperCase(), signal)).resolves.toBeUndefined();
    for (const bad of [undefined, 'not-a-sha', '0'.repeat(64)]) {
      await expect(verifyModel(path, bad, signal)).rejects.toThrow();
    }
    await expect(verifyModel(path + '.missing', sha, signal)).rejects.toThrow();
    await expect(verifyModel(root, sha, signal)).rejects.toThrow();
    await expect(verifyModel(path, sha, AbortSignal.abort())).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
