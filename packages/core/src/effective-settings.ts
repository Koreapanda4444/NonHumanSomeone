import type { Repository, Room } from './ports.js';
import type { Character } from './characters.js';
import { composeStyle, type Style } from './style.js';
import { ParticipationModes } from './participation-modes.js';
export function effectiveImages(
  store: Repository,
  room: Room,
  configured = store.get<{ id: string; configured: boolean }>('settings', 'image-runtime')
    ?.configured ?? false,
) {
  const global =
    store.get<{ id: string; value: boolean }>('settings', 'images-enabled')?.value ?? false;
  const guild =
    !room.guildId ||
    store.get<{ id: string; images?: boolean }>('settings', 'discord-guild:' + room.guildId)
      ?.images !== false;
  const local =
    store.get<{ id: string; value: boolean }>('settings', 'image-enabled:' + room.id)?.value !==
    false;
  return {
    global,
    guild,
    room: local,
    configured,
    enabled: global && guild && local && configured,
  };
}
/** One precedence calculation shared by generation, commands and operator diagnostics. */
export function effectiveSettings(store: Repository, room: Room, character: Character) {
  const participation = new ParticipationModes(store).resolve(room);
  const guild = room.guildId
    ? store.get<{
        id: string;
        disabled?: boolean;
        style?: Style['length'];
        relation?: Style['relation'];
      }>('settings', 'discord-guild:' + room.guildId)
    : undefined;
  const behavior = store.get<{ id: string; enabled?: boolean }>(
    'settings',
    'room-behavior:' + room.id,
  );
  return {
    characterId: character.id,
    revision: room.revision,
    participation,
    enabled:
      participation.mode !== 'OFF' &&
      !guild?.disabled &&
      behavior?.enabled !== false &&
      store.get<{ id: string; enabled: boolean }>('settings', 'platform:' + room.platform)
        ?.enabled !== false,
    explicitLength: Boolean(
      guild?.style ||
      store.get<{ id: string; value: Partial<Style> }>('settings', 'default-style')?.value.length ||
      store.get<{ id: string; value: Partial<Style> }>('settings', 'room-style:' + room.id)?.value
        .length,
    ),
    style: composeStyle(character, {
      ...store.get<{ id: string; value: Partial<Style> }>('settings', 'default-style')?.value,
      ...(guild?.style ? { length: guild.style } : {}),
      ...(guild?.relation ? { relation: guild.relation } : {}),
      ...store.get<{ id: string; value: Partial<Style> }>('settings', 'room-style:' + room.id)
        ?.value,
    }),
    images: effectiveImages(store, room),
  };
}
