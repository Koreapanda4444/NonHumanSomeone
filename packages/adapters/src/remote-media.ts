import { z } from 'zod';
import type { Engine } from '../../core/src/engine.js';
import type { IncomingEvent } from '../../core/src/types.js';
import { actorFor, isMember } from '../../core/src/scopes.js';
import type { MediaService } from '../../storage/src/media.js';
export const remoteAttachmentSchema = z
  .object({
    url: z.string().url().max(8000),
    name: z.string().max(120).default('attachment'),
    mime: z.string().max(100).optional(),
    size: z.number().int().nonnegative().optional(),
    type: z.string().max(40).optional(),
  })
  .strict();
export type RemoteAttachment = z.infer<typeof remoteAttachmentSchema>;
function mediaUrl(value: string, platform: IncomingEvent['platform']) {
  const u = new URL(value);
  const allowed =
    platform === 'discord'
      ? ['cdn.discordapp.com', 'media.discordapp.net']
      : platform === 'instagram'
        ? ['cdninstagram.com', 'fbcdn.net', 'fbsbx.com']
        : [];
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    !allowed.some((h) => u.hostname === h || u.hostname.endsWith('.' + h))
  )
    throw Error('Unsupported media origin');
  return u.href;
}
export async function receiveRemoteMedia(
  engine: Engine,
  media: MediaService,
  event: IncomingEvent,
  raw: RemoteAttachment[],
  transport: typeof fetch = fetch,
  signal?: AbortSignal,
) {
  const room = engine.roomFor(event),
    actor = actorFor(engine.store, event),
    version =
      engine.store.get<{ id: string; value: number }>('settings', 'permissions-version')?.value ??
      0;
  const allowed = () => {
    const current = engine.store.get<typeof room>('rooms', room.id);
    return (
      !engine.isStopping &&
      !signal?.aborted &&
      !!current &&
      current.policyVersion === room.policyVersion &&
      current.segment === room.segment &&
      isMember(engine.store, room.id, actor) &&
      (engine.store.get<{ id: string; value: number }>('settings', 'permissions-version')?.value ??
        0) === version
    );
  };
  const attachments: { id: string; mime: string }[] = [],
    issues: { index: number; reason: string }[] = [];
  let total = 0;
  if (raw.length > 5)
    return {
      attachments,
      attachmentIssues: [{ index: 0, reason: '파일은 최대 5개까지 받을 수 있어.' }],
    };
  for (const [index, value] of raw.entries())
    try {
      if (!allowed()) throw Error('revoked');
      const a = remoteAttachmentSchema.parse(value),
        url = mediaUrl(a.url, event.platform);
      if (a.type && !['image', 'file', 'audio'].includes(a.type)) throw Error('unsupported type');
      if ((a.size ?? 0) > 10 * 1024 * 1024) throw Error('size');
      const response = await transport(url, {
        redirect: 'error',
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
          : AbortSignal.timeout(15000),
        headers: {
          Accept:
            'image/png,image/jpeg,image/webp,image/gif,text/plain,application/pdf,audio/wav,audio/ogg,audio/webm',
        },
      });
      if (!allowed() || !response.ok || !response.body) throw Error('unavailable');
      const mime = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      if ((a.mime && a.mime !== mime) || (a.type === 'image' && !mime.startsWith('image/')))
        throw Error('mime');
      const remaining = Math.min(10 * 1024 * 1024, 20 * 1024 * 1024 - total),
        declared = Number(response.headers.get('content-length') ?? 0);
      if (declared > remaining) throw Error('size');
      const reader = response.body.getReader(),
        chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          if (!allowed()) throw Error('revoked');
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > remaining) throw Error('size');
          chunks.push(part.value);
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      if (!allowed()) throw Error('revoked');
      const bytes = Buffer.concat(chunks),
        saved = await media.create(actor, room.id, bytes, mime, a.name);
      if (!allowed()) {
        await media.delete(actor, saved.id);
        throw Error('revoked');
      }
      total += size;
      attachments.push({ id: saved.id, mime: saved.mime });
    } catch {
      issues.push({
        index: index + 1,
        reason: '첨부 파일을 받을 수 없어. 형식·용량·만료·접근 권한을 확인해줘.',
      });
    }
  if (issues.length) {
    for (const a of attachments) await media.delete(actor, a.id).catch(() => {});
    return { attachments: [], attachmentIssues: issues };
  }
  return { attachments, attachmentIssues: [] };
}
