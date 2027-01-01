import type { Express, Request } from 'express';
import { z } from 'zod';
import type { Room } from '../../../packages/core/src/ports.js';
import {
  ParticipationModes,
  participationModeSchema,
  followupWindowSchema,
} from '../../../packages/core/src/participation-modes.js';
import {
  ParticipationPreferences,
  participationTargetsSchema,
} from '../../../packages/core/src/participation-preferences.js';
import { autonomyLimitsSchema } from '../../../packages/core/src/autonomy-quota.js';
import { isMember } from '../../../packages/core/src/scopes.js';
import { roomAccess, mayManageRoom } from './rooms.js';
import { ApiError, type AppDependencies } from './app.js';
export function registerParticipation(app: Express, deps: AppDependencies) {
  const { store, engine } = deps,
    modes = new ParticipationModes(store),
    preferences = new ParticipationPreferences(store);
  const affected = (room: Room) =>
    store
      .list<Room>('rooms')
      .filter(
        (r) =>
          r.id === room.id ||
          (!room.threadId &&
            room.externalRoomId &&
            r.threadId &&
            r.platform === room.platform &&
            r.accountId === room.accountId &&
            r.externalRoomId === room.externalRoomId),
      );
  const snapshot = (req: Request, room: Room) => ({
    mode: modes.resolve(room),
    override: modes.read(room) ?? null,
    window: modes.window(room),
    windowOverride:
      store.get<{ id: string; followupWindowMs: number }>(
        'settings',
        'participation-timing:' + room.id,
      )?.followupWindowMs ?? null,
    targets: preferences.targets(room),
    targetsOverride:
      store.get<{ id: string; value: unknown }>('settings', 'participation-targets:' + room.id)
        ?.value ?? null,
    limits: engine.autonomyQuota.limits(room),
    limitsOverride:
      store.get<{ id: string; limits: unknown }>('settings', 'autonomy-limits:room:' + room.id)
        ?.limits ?? null,
    personal: preferences.status(req.user!.id, room),
    mayManage:
      room.platform === 'discord' && room.guildId
        ? mayManageRoom(req.user!, room)
        : room.ownerId === req.user!.id || req.user!.role === 'owner',
    affectedRooms: affected(room).map((r) => ({
      id: isMember(store, r.id, req.user!.id) ? r.id : null,
      name: isMember(store, r.id, req.user!.id) ? r.name : '이름 비공개 스레드',
    })),
  });
  app.get('/api/v1/rooms/:id/participation', (req, res) =>
    res.json(snapshot(req, roomAccess(deps, req))),
  );
  app.patch('/api/v1/rooms/:id/participation', (req, res) => {
    const room = roomAccess(deps, req);
    if (
      room.platform === 'discord' && room.guildId
        ? !mayManageRoom(req.user!, room)
        : room.ownerId !== req.user!.id && req.user!.role !== 'owner'
    )
      throw new ApiError(403, 'Room management permission required');
    const input = z
      .object({
        mode: participationModeSchema.nullable().optional(),
        followupWindowMs: followupWindowSchema.nullable().optional(),
        targets: participationTargetsSchema.nullable().optional(),
        limits: autonomyLimitsSchema.omit({ guildHourly: true }).partial().nullable().optional(),
      })
      .strict()
      .parse(req.body);
    store.transaction(() => {
      if (input.mode !== undefined) {
        if (input.mode === null) modes.resetRoom(room);
        else modes.setRoom(room, input.mode);
      }
      if (input.followupWindowMs !== undefined)
        modes.setWindow(room, input.followupWindowMs ?? undefined);
      if (input.targets !== undefined) preferences.setTargets(room, input.targets);
      if (input.limits !== undefined) {
        if (input.limits === null) store.remove('settings', 'autonomy-limits:room:' + room.id);
        else engine.autonomyQuota.set(room, 'room', input.limits);
        for (const r of affected(room))
          store.put('rooms', {
            ...store.get<Room>('rooms', r.id)!,
            policyVersion: store.get<Room>('rooms', r.id)!.policyVersion + 1,
          });
      }
    });
    engine.outbox.cancel((a) =>
      affected(room).some((r) => r.id === engine.findTurn(a.payloadRef)?.roomId),
    );
    res.json(snapshot(req, store.get<Room>('rooms', room.id)!));
  });
}
