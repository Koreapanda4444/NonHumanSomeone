import type { Repository, Room, Table } from './ports.js';
import { permissionChange } from './links.js';
export function deleteRoom(store: Repository, room: Room, now: number) {
  store.transaction(() => {
    const sources = new Set<string>();
    for (const table of [
      'turns',
      'members',
      'schedules',
      'media',
      'summaries',
      'memories',
      'inbox',
      'outbox',
      'segments',
      'bindings',
      'interaction_states',
      'settings',
    ] as Table[]) {
      for (const row of store.list<{
        id: string;
        roomId?: string;
        scopeId?: string;
        sourceEventId?: string;
        payloadRef?: string;
        event?: { roomId: string; accountId?: string; platform?: string; threadId?: string };
        destination?: { roomId: string; accountId?: string; platform?: string; threadId?: string };
      }>(table)) {
        let scopeRoom = '';
        try {
          scopeRoom = JSON.parse(row.scopeId ?? '[]')[2] ?? '';
        } catch {}
        let legacyStateRoom = '';
        if (table === 'interaction_states')
          try {
            legacyStateRoom = JSON.parse(row.id)[0] ?? '';
          } catch {}
        if (
          legacyStateRoom === room.id ||
          row.roomId === room.id ||
          scopeRoom === room.id ||
          row.event?.roomId === room.id ||
          row.destination?.roomId === room.id ||
          (row.event?.roomId === room.externalRoomId &&
            row.event?.accountId === room.accountId &&
            row.event?.platform === room.platform &&
            (row.event?.threadId ?? '') === (room.threadId ?? '')) ||
          (row.destination?.roomId === room.externalRoomId &&
            row.destination?.accountId === room.accountId &&
            row.destination?.platform === room.platform &&
            (row.destination?.threadId ?? '') === (room.threadId ?? '')) ||
          sources.has(row.sourceEventId ?? '') ||
          sources.has(row.payloadRef ?? '')
        ) {
          sources.add(row.id);
          if (row.sourceEventId) sources.add(row.sourceEventId);
          store.remove(table, row.id);
          store.put('tombstones', {
            id: table + ':' + row.id,
            table,
            entityId: row.id,
            at: now,
            deleted: true,
          });
        }
      }
    }
    for (const table of ['memory_sources', 'grants'] as const)
      for (const x of store.list<{ id: string; memoryId?: string; turnId?: string }>(table))
        if (sources.has(x.memoryId ?? '') || sources.has(x.turnId ?? '')) store.remove(table, x.id);
    store.remove('rooms', room.id);
    store.put('tombstones', {
      id: 'rooms:' + room.id,
      table: 'rooms',
      entityId: room.id,
      at: now,
      deleted: true,
    });
    permissionChange(store);
  });
}
