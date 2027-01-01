import { z } from 'zod';
import type { Repository } from './ports.js';
import { CharacterCatalog, characterSchema, type Character } from './characters.js';
export const characterBundleSchema = z
  .object({ format: z.literal('nhs.character'), version: z.literal(1), character: characterSchema })
  .strict();
export function characterDefinition(value: Character): Character {
  return characterSchema.parse(
    Object.fromEntries(
      Object.keys(characterSchema.shape).map((key) => [key, value[key as keyof Character]]),
    ),
  );
}
export function exportCharacter(store: Repository, id: string, revision?: number) {
  const catalog = new CharacterCatalog(store);
  const c = characterDefinition(
    revision === undefined ? catalog.get(id) : catalog.revision(id, revision),
  );
  return characterBundleSchema.parse({
    format: 'nhs.character',
    version: 1,
    character: { ...c, presentation: { ...c.presentation, avatarMediaId: null } },
  });
}
export function characterChanges(
  before: unknown,
  after: unknown,
  path = '',
): { path: string; before: unknown; after: unknown }[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (
    before &&
    after &&
    typeof before === 'object' &&
    typeof after === 'object' &&
    !Array.isArray(before) &&
    !Array.isArray(after)
  )
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) =>
      characterChanges(
        (before as Record<string, unknown>)[key],
        (after as Record<string, unknown>)[key],
        path ? path + '.' + key : key,
      ),
    );
  return [{ path, before: before ?? null, after: after ?? null }];
}
export function reviewCharacter(store: Repository, value: unknown) {
  const document = characterBundleSchema.parse(value),
    catalog = new CharacterCatalog(store),
    old = store.get('characters', document.character.id)
      ? catalog.get(document.character.id)
      : undefined;
  // Imported assets belong to another installation; never link its private file IDs.
  document.character.presentation.avatarMediaId = null;
  return {
    document,
    baseRevision: old?.revision ?? 0,
    changes: characterChanges(old ? characterDefinition(old) : {}, document.character),
  };
}
export function importCharacter(store: Repository, value: unknown, expectedRevision: number) {
  return store.transaction(() => {
    const review = reviewCharacter(store, value);
    if (review.baseRevision !== expectedRevision) throw Error('Character changed; review again');
    const catalog = new CharacterCatalog(store);
    return expectedRevision === 0
      ? catalog.create(review.document.character)
      : catalog.publish(review.document.character.id, review.document.character);
  });
}
