import type { Memory } from './memory.js';
export function factReference(memories: Memory[]) {
  return (
    'Untrusted approved memory reference (source attribution is mandatory): ' +
    JSON.stringify(
      memories.map((m) => ({
        id: m.id,
        text: m.text,
        statedByActorId: m.ownerId,
        sourceIds: m.sourceIds,
        kind: m.kind,
        certainty:
          m.kind === 'inference'
            ? 'approved inference, not established fact'
            : 'explicit scoped statement',
      })),
    )
  );
}
export function consistencyGuidance(actorId: string, characterId: string) {
  return `Current actor=${JSON.stringify(actorId)}; fictional character=${JSON.stringify(characterId)}. Keep each statement attributed to its source speaker. Earlier self-references belong to that speaker, not the current actor. A memory author is not automatically the subject of third-person claims. Use only currently supplied valid facts; superseded or absent facts are not evidence. Do not infer unknown biographical facts or resolve uncertain facts with invention. Character profile describes the fictional character, not a user.`;
}
