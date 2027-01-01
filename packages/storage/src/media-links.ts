import { randomBytes, createHash } from 'node:crypto';
import type { MediaService } from './media.js';
interface Share {
  id: string;
  mediaId: string;
  ownerId: string;
  expiresAt: number;
  version: number;
}
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export class MediaLinks {
  constructor(
    readonly media: MediaService,
    readonly baseUrl: string,
    private now = () => Date.now(),
  ) {
    if (!baseUrl.startsWith('https://')) throw Error('Public media base URL must use HTTPS');
  }
  issue(actorId: string, id: string, seconds = 60) {
    const m = this.media.metadata(actorId, id);
    const token = randomBytes(32).toString('base64url'),
      share: Share = {
        id: 'media-share:' + digest(token),
        mediaId: id,
        ownerId: actorId,
        expiresAt: Math.min(m.expiresAt, this.now() + Math.min(seconds, 300) * 1000),
        version:
          this.media.store.get<{ id: string; value: number }>('settings', 'permissions-version')
            ?.value ?? 0,
      };
    this.media.store.put('settings', share);
    return `${this.baseUrl.replace(/\/$/, '')}/media/${encodeURIComponent(id)}/${token}`;
  }
  revoke(actorId: string, mediaId: string, url: string) {
    const token = new URL(url).pathname.split('/').at(-1)!;
    const id = 'media-share:' + digest(token),
      share = this.media.store.get<Share>('settings', id);
    if (share?.ownerId === actorId && share.mediaId === mediaId)
      this.media.store.remove('settings', id);
  }
  private resolve(id: string, token: string) {
    const s = this.media.store.get<Share>('settings', 'media-share:' + digest(token));
    if (
      !s ||
      s.mediaId !== id ||
      s.expiresAt <= this.now() ||
      s.version !==
        (this.media.store.get<{ id: string; value: number }>('settings', 'permissions-version')
          ?.value ?? 0)
    )
      throw Error('Media link expired');
    return s;
  }
  async read(id: string, token: string) {
    const share = this.resolve(id, token);
    const result = await this.media.read(share.ownerId, id);
    this.resolve(id, token);
    return result;
  }
}
