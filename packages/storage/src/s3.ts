import {
  S3Client,
  type S3ClientConfig,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ObjectBackend } from './media.js';
export class S3Objects implements ObjectBackend {
  readonly name = 's3';
  readonly client: S3Client;
  constructor(
    private bucket: string,
    config: S3ClientConfig,
  ) {
    if (!bucket) throw Error('S3 bucket required');
    this.client = new S3Client({
      requestHandler: { connectionTimeout: 5000, requestTimeout: 30000 },
      ...config,
    });
  }
  async put(key: string, bytes: Buffer, mime: string) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: 'nhs/' + key,
        Body: bytes,
        ContentType: mime,
      }),
    );
  }
  async get(key: string) {
    const r = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: 'nhs/' + key }),
    );
    if (!r.Body) throw Error('Missing S3 object');
    return Buffer.from(await r.Body.transformToByteArray());
  }
  async remove(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: 'nhs/' + key }));
  }
  async url(key: string, seconds: number) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: 'nhs/' + key }),
      { expiresIn: Math.max(1, Math.min(300, seconds)) },
    );
  }
}
