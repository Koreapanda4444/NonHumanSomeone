import { z } from 'zod';
import type { Repository, Room } from './ports.js';
import type { Platform } from './types.js';
export const reactionAssetsSchema = z
  .array(
    z
      .object({
        id: z.string().min(1).max(80),
        kind: z.enum(['gif', 'sticker', 'emoji']),
        mediaId: z.string().uuid().optional(),
        emoji: z.string().max(16).optional(),
        platforms: z
          .array(z.enum(['web', 'discord', 'instagram']))
          .min(1)
          .max(3),
      })
      .strict()
      .refine((v) => (v.kind === 'emoji' ? !!v.emoji && !v.mediaId : !!v.mediaId && !v.emoji)),
  )
  .max(20);
export type ReactionAsset = z.infer<typeof reactionAssetsSchema>[number];
export class Reactions {
  constructor(readonly store: Repository) {}
  private key(actorId: string, room: Room) {
    return 'reactions:' + JSON.stringify([actorId, room.id, room.characterId]);
  }
  enabled(actorId: string, room: Room) {
    return (
      this.store.get<{ id: string; enabled: boolean }>('settings', this.key(actorId, room))
        ?.enabled !== false
    );
  }
  setEnabled(actorId: string, room: Room, enabled: boolean) {
    this.store.put('settings', { id: this.key(actorId, room), enabled });
  }
  assets(room: Room) {
    return reactionAssetsSchema.parse(
      this.store.get<{ id: string; assets: unknown }>('settings', 'reaction-assets:' + room.id)
        ?.assets ?? [],
    );
  }
  setAssets(room: Room, value: unknown) {
    if (room.kind === 'temporary') throw Error('Temporary rooms do not retain reaction assets');
    const assets = reactionAssetsSchema.parse(value);
    this.store.put('settings', { id: 'reaction-assets:' + room.id, assets });
    return assets;
  }
  choose(
    actorId: string,
    room: Room,
    platform: Platform,
    requestId: string,
    canRead: (id: string, kind: ReactionAsset['kind']) => boolean,
  ) {
    if (!this.enabled(actorId, room)) return { text: '알겠어.' };
    const assets = this.assets(room).filter(
      (a) =>
        a.platforms.includes(platform) &&
        (a.kind === 'emoji' || platform !== 'instagram') &&
        (!a.mediaId || canRead(a.mediaId, a.kind)),
    );
    const index = [...requestId].reduce(
        (n, c) => (n + c.codePointAt(0)!) % Math.max(1, assets.length),
        0,
      ),
      asset = assets[index];
    return asset?.mediaId
      ? { text: '알겠어.', attachmentIds: [asset.mediaId], reactionKind: asset.kind }
      : { text: asset?.emoji ?? '👍', reactionKind: 'emoji' as const };
  }
}
