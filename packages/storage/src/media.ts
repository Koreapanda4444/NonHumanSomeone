import { ceiling } from '../../core/src/policy.js';
import { randomUUID } from 'node:crypto';
import { mkdir, open, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';
import type { Repository, Room } from '../../core/src/ports.js';
import { isMember } from '../../core/src/scopes.js';
export interface ObjectBackend {
  name: string;
  put(key: string, bytes: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
  url?(key: string, seconds: number): Promise<string>;
}
export class LocalObjects implements ObjectBackend {
  readonly name = 'local';
  constructor(readonly directory: string) {}
  path(key: string) {
    if (!/^[a-f0-9-]{36}$/.test(key)) throw Error('Invalid media key');
    return resolve(this.directory, key);
  }
  async put(key: string, bytes: Buffer, _mime: string) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const file = await open(
      this.path(key),
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await file.writeFile(bytes);
    } finally {
      await file.close();
    }
  }
  async get(key: string) {
    const f = await open(this.path(key), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      return await f.readFile();
    } finally {
      await f.close();
    }
  }
  async remove(key: string) {
    await unlink(this.path(key)).catch((e) => {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    });
  }
}
export interface Media {
  id: string;
  ownerId: string;
  roomId: string;
  mime: string;
  name: string;
  size: number;
  expiresAt: number;
  backend: string;
  key: string;
  rating?: number;
  createdAt?: number;
  requestId?: string;
  rootRequestId?: string;
  sourceTurnId?: string;
}
export function sniff(bytes: Buffer, mime: string) {
  if (bytes.length > 10 * 1024 * 1024 || !bytes.length)
    throw Error('File size must be 1 byte to 10 MiB');
  const matches: Record<string, boolean> = {
    'image/gif': ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)),
    'image/png': bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/jpeg': bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
    'image/webp':
      bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
    'application/pdf': bytes.toString('ascii', 0, 5) === '%PDF-',
    'audio/wav':
      bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE',
    'audio/ogg': bytes.toString('ascii', 0, 4) === 'OggS',
    'audio/webm': bytes.subarray(0, 4).equals(Buffer.from([26, 69, 223, 163])),
    'text/plain': !bytes.includes(0) && !bytes.toString('utf8').includes('\uFFFD'),
  };
  if (!matches[mime]) throw Error('Unsupported or mismatched file type');
  return mime;
}
export class MediaService {
  private ephemeral = new Map<string, { media: Media; bytes: Buffer }>();
  readonly backends: Map<string, ObjectBackend>;
  constructor(
    readonly store: Repository,
    readonly backend: ObjectBackend,
    private now = () => Date.now(),
    additional: ObjectBackend[] = [],
  ) {
    this.backends = new Map([backend, ...additional].map((b) => [b.name, b]));
  }
  async create(
    ownerId: string,
    roomId: string,
    bytes: Buffer,
    mime: string,
    name: string,
    ttl = 86400000,
    provenance?: { requestId: string; rootRequestId: string; sourceTurnId: string },
  ) {
    const room = this.store.get<Room>('rooms', roomId);
    if (!room || !isMember(this.store, roomId, ownerId)) throw Error('Forbidden file destination');
    sniff(bytes, mime);
    if (ttl <= 0 || ttl > 30 * 86400000) throw Error('Invalid media retention');
    const id = randomUUID(),
      media: Media = {
        id,
        key: id,
        createdAt: this.now(),
        ...provenance,
        ownerId,
        roomId,
        mime,
        name: name.replace(/[\x00-\x1f/\\]/g, '_').slice(0, 120) || 'file',
        rating: this.cap(ownerId, room),
        size: bytes.length,
        expiresAt: this.now() + ttl,
        backend: room.kind === 'temporary' ? 'ephemeral' : this.backend.name,
      };
    if (room.kind === 'temporary') this.ephemeral.set(id, { media, bytes: Buffer.from(bytes) });
    else {
      await this.backend.put(id, bytes, mime);
      const current = this.store.get<Room>('rooms', roomId);
      if (
        !current ||
        current.policyVersion !== room.policyVersion ||
        current.segment !== room.segment ||
        !isMember(this.store, roomId, ownerId)
      ) {
        await this.backend.remove(id);
        throw Error('File destination revoked during upload');
      }
      this.store.put('media', media);
    }
    return media;
  }
  private cap(actor: string, room: Room) {
    const char = this.store.get<{ id: string; rating: number }>(
      'character_revisions',
      room.characterId + ':' + room.revision,
    );
    return ceiling(
      room.rating,
      char?.rating ?? 0,
      this.store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
      this.store.get<{ id: string; value: number }>('settings', 'user-rating:' + actor)?.value ?? 0,
    );
  }
  metadata(actorId: string, id: string) {
    const media = this.ephemeral.get(id)?.media ?? this.store.get<Media>('media', id);
    if (!media || media.expiresAt <= this.now()) throw Error('Media expired or missing');
    const room = this.store.get<Room>('rooms', media.roomId);
    if (
      !room ||
      !isMember(this.store, room.id, actorId) ||
      (media.rating ?? 0) > this.cap(actorId, room) ||
      (media.ownerId !== actorId &&
        (room.kind !== 'group' || !isMember(this.store, room.id, actorId)))
    )
      throw Error('Forbidden file');
    if (media.sourceTurnId && room.kind !== 'temporary') {
      const source = this.store.get<{
        id: string;
        roomId: string;
        deleted?: boolean;
        expiresAt: number;
      }>('turns', media.sourceTurnId);
      if (!source || source.roomId !== room.id || source.deleted || source.expiresAt <= this.now())
        throw Error('Image source unavailable');
    }
    return media;
  }
  list(actorId: string, roomId: string, page = 1, pageSize = 20) {
    const room = this.store.get<Room>('rooms', roomId);
    if (!room || !isMember(this.store, roomId, actorId)) throw Error('Forbidden media history');
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 50
    )
      throw Error('Invalid media page');
    if (room.kind === 'temporary') return { page, pageSize, total: 0, items: [] };
    const all = this.store
      .list<Media>('media')
      .filter((m) => {
        if (m.roomId !== roomId || !m.mime.startsWith('image/')) return false;
        try {
          this.metadata(actorId, m.id);
          return true;
        } catch {
          return false;
        }
      })
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || a.id.localeCompare(b.id));
    return {
      page,
      pageSize,
      total: all.length,
      items: all
        .slice((page - 1) * pageSize, page * pageSize)
        .map((m) => ({ ...this.publicMetadata(m), canDelete: m.ownerId === actorId })),
    };
  }
  setExpiry(actorId: string, id: string, expiresAt: number) {
    const m = this.metadata(actorId, id);
    if (
      m.ownerId !== actorId ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= this.now() ||
      expiresAt > this.now() + 30 * 86400000
    )
      throw Error('Invalid media expiry');
    const next = { ...m, expiresAt };
    const temporary = this.ephemeral.get(id);
    if (temporary) this.ephemeral.set(id, { ...temporary, media: next });
    else this.store.put('media', next);
    return this.publicMetadata(next);
  }
  async read(actorId: string, id: string) {
    const media = this.metadata(actorId, id);
    const bytes =
      this.ephemeral.get(id)?.bytes ?? (await this.backends.get(media.backend)!.get(media.key));
    const current = this.metadata(actorId, id);
    sniff(bytes, current.mime);
    return { media: current, bytes };
  }
  async delete(actorId: string, id: string) {
    const m = this.ephemeral.get(id)?.media ?? this.store.get<Media>('media', id);
    if (!m || m.ownerId !== actorId) throw Error('Forbidden file');
    if (m.backend === 'ephemeral') this.ephemeral.delete(id);
    else {
      this.store.transaction(() => {
        this.store.put('settings', { id: 'media-orphan:' + id, backend: m.backend, key: m.key });
        this.store.remove('media', id);
        this.store.put('tombstones', {
          id: 'media:' + id,
          table: 'media',
          entityId: id,
          deleted: true,
          at: this.now(),
        });
      });
      await this.cleanupOrphans();
    }
  }
  enqueueRoomCleanup(roomId: string) {
    for (const file of this.store.list<Media>('media').filter((m) => m.roomId === roomId))
      this.store.put('settings', {
        id: 'media-orphan:' + file.id,
        backend: file.backend,
        key: file.key,
      });
  }
  async cleanupOrphans() {
    for (const job of this.store.list<{ id: string; backend: string; key: string }>('settings')) {
      if (!job.id.startsWith('media-orphan:')) continue;
      try {
        const backend = this.backends.get(job.backend);
        if (!backend) continue;
        await backend.remove(job.key);
        this.store.remove('settings', job.id);
      } catch {
        // Access has already been revoked. Retry physical cleanup during maintenance.
      }
    }
  }
  clearTemporary(actorId?: string) {
    for (const [id, e] of this.ephemeral)
      if (!actorId || e.media.ownerId === actorId) this.ephemeral.delete(id);
  }
  async sweep() {
    for (const m of this.store.list<Media>('media'))
      if (
        m.expiresAt <= this.now() ||
        (m.sourceTurnId &&
          (() => {
            const source = this.store.get<{ id: string; deleted?: boolean; expiresAt: number }>(
              'turns',
              m.sourceTurnId!,
            );
            return !source || source.deleted || source.expiresAt <= this.now();
          })())
      )
        await this.delete(m.ownerId, m.id);
    for (const [id, e] of this.ephemeral)
      if (e.media.expiresAt <= this.now()) this.ephemeral.delete(id);
    await this.cleanupOrphans();
  }
  publicMetadata(media: Media) {
    const { key: _, backend: __, ownerId: ___, ...safe } = media;
    return safe;
  }
}
