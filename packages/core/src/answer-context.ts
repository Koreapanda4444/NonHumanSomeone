import type { Repository } from './ports.js';
import type { Turn } from './engine.js';
export function answerGroup(store: Repository, turn: Turn): string {
  let current = turn;
  const seen = new Set<string>();
  while (current.regeneratedFrom) {
    if (seen.has(current.id)) throw Error('Invalid version chain');
    seen.add(current.id);
    const parent = store.get<Turn>('turns', current.regeneratedFrom);
    if (!parent || parent.roomId !== turn.roomId || parent.role !== 'assistant') break;
    current = parent;
  }
  return current.id;
}
export function activeAnswerId(
  store: Repository,
  groupId: string,
  turns = store.list<Turn>('turns'),
) {
  const marker = store.get<{ id: string; activeId: string }>(
    'settings',
    'answer-active:' + groupId,
  );
  if (marker) return marker.activeId;
  return turns
    .filter(
      (t) =>
        t.role === 'assistant' &&
        !t.deleted &&
        t.status === 'sent' &&
        answerGroup(store, t) === groupId,
    )
    .sort((a, b) => a.sequence - b.sequence)
    .at(-1)?.id;
}
export function answerContext(store: Repository, turns: Turn[]) {
  const cache = new Map<string, string | undefined>();
  return turns.filter((t) => {
    if (t.role === 'user') return !t.regeneratedFrom;
    const group = answerGroup(store, t);
    if (!cache.has(group)) cache.set(group, activeAnswerId(store, group, turns));
    return cache.get(group) === t.id;
  });
}
export function activeAnswerSource(store: Repository, turn: Turn) {
  return turn.role !== 'assistant' || activeAnswerId(store, answerGroup(store, turn)) === turn.id;
}
