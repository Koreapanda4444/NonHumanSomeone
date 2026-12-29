import lockfile from 'proper-lockfile';
import { mkdir, realpath } from 'node:fs/promises';
import { resolve, join } from 'node:path';
/** Shared by every process that can write the same repository or revocation journal. */
export async function acquireDataLock(directory: string) {
  const path = resolve(directory);
  await mkdir(path, { recursive: true, mode: 0o700 });
  try {
    return await lockfile.lock(join(await realpath(path), 'writer'), {
      realpath: false,
      stale: 30000,
      update: 5000,
      retries: 0,
      onCompromised: () => {
        // Lost exclusivity cannot safely continue platform sends or journal writes.
        process.exitCode = 1;
        process.emit('SIGTERM');
      },
    });
  } catch {
    throw Error('Data directory is already locked; stop the other writer before starting');
  }
}
