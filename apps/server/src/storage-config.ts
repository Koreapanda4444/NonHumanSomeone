import { LocalObjects, type ObjectBackend } from '../../../packages/storage/src/media.js';
import { S3Objects } from '../../../packages/storage/src/s3.js';
import { join } from 'node:path';
export function createObjects(
  dataDir: string,
  env: NodeJS.ProcessEnv = process.env,
): { local: LocalObjects; selected: ObjectBackend } {
  const local = new LocalObjects(join(dataDir, 'media'));
  if (!env.MEDIA_BACKEND || env.MEDIA_BACKEND === 'local') return { local, selected: local };
  if (env.MEDIA_BACKEND !== 's3') throw Error('Unsupported media backend');
  const required = [
    'S3_BUCKET',
    'S3_REGION',
    'S3_ENDPOINT',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
  ];
  if (required.some((k) => !env[k])) throw Error('Incomplete S3 configuration');
  if (!env.S3_ENDPOINT!.startsWith('https://')) throw Error('S3 endpoint must use HTTPS');
  return {
    local,
    selected: new S3Objects(env.S3_BUCKET!, {
      region: env.S3_REGION!,
      endpoint: env.S3_ENDPOINT!,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID!,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
      },
      maxAttempts: 1,
    }),
  };
}
