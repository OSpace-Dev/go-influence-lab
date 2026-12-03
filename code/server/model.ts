import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

export async function verifyModel(path: string, expected: string | undefined, signal: AbortSignal): Promise<void> {
  if (!expected || !/^[0-9a-f]{64}$/i.test(expected) || !(await stat(path)).isFile()) {
    throw new Error('Invalid model path or checksum');
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
  if (hash.digest('hex') !== expected.toLowerCase()) throw new Error('Model checksum mismatch');
}
