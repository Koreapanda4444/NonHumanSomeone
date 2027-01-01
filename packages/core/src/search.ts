import type { Memory } from './memory.js';
import type { Turn } from './engine.js';
const groups = [
  ['게임', '겜', '프로젝트', '플젝', '타이틀'],
  ['피아노', '건반', '키보드', 'piano'],
  ['일정', '날짜', '약속', '스케줄'],
  ['학교', '교내', '학업'],
  ['고양이', '냥이', 'cat'],
];
const stop = new Set([
  '이름',
  '제목',
  '뭐',
  '무엇',
  '어떤',
  '알려줘',
  '알려',
  '기억',
  '지난번',
  '전에',
  '다시',
  '내가',
  '나의',
  '요즘',
  '우리',
  '하던',
  '만들던',
  '만드는',
  '개발',
  '관련',
  '알려줄래',
  '있어',
  '있었지',
  '뭐였지',
]);
export function terms(text: string) {
  const normal = text.normalize('NFKC').toLowerCase();
  const compact = normal.replace(/\s+/gu, '');
  const tokens = (normal.match(/[\p{L}\p{N}]+/gu) ?? []).map((x) =>
    x.replace(
      /(?:에게서|한테서|으로는|에서는|이라고요|이라고|이야|야|에서의|에선|으로|에서|이랑|에게|한테|하고|라는|이란|은|는|을|를|의|에|가|와|과|도)$/u,
      '',
    ),
  );
  const result = new Set(tokens.filter((x) => x.length >= 2 && !stop.has(x)));
  let syllables: string[] = [];
  const flush = () => {
    if (syllables.length >= 2) {
      const joined = syllables.join('');
      if (!stop.has(joined)) result.add(joined);
    }
    syllables = [];
  };
  for (const token of tokens) {
    if (/^[가-힣]$/u.test(token)) syllables.push(token);
    else flush();
  }
  flush();
  for (const group of groups)
    if (group.some((t) => compact.includes(t))) result.add('@' + group[0]);
  return result;
}
export function keywordScore(memory: Memory, query: string) {
  const q = terms(query),
    t = terms(memory.text + ' ' + memory.keywords.join(' '));
  return [...q].reduce((sum, x) => sum + (t.has(x) ? (x.startsWith('@') ? 5 : 2) : 0), 0);
}
export function searchMemories(
  memories: Memory[],
  query: string,
  maxChars = 5000,
  now = Date.now(),
) {
  let since = -Infinity,
    before = Infinity;
  const day = Math.floor(now / 86400000) * 86400000;
  if (/오늘.*(?:저장|기록|기억한)/u.test(query)) {
    since = day;
    before = day + 86400000;
  } else if (/어제.*(?:저장|기록|기억한)/u.test(query)) {
    since = day - 86400000;
    before = day;
  } else if (/최근.*(?:저장|기록|기억한)/u.test(query)) since = now - 7 * 86400000;
  memories = memories.filter((m) => m.createdAt >= since && m.createdAt < before);
  const q = terms(query);
  if (!q.size) return [];
  const scored = memories
    .map((m) => {
      const t = terms(m.text + ' ' + m.keywords.join(' '));
      const score = [...q].reduce((n, x) => n + (t.has(x) ? (x.startsWith('@') ? 5 : 2) : 0), 0);
      return { m, score };
    })
    .filter((x) => x.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.m.kind === 'fact' ? -1 : 0) - (b.m.kind === 'fact' ? -1 : 0) ||
        b.m.createdAt - a.m.createdAt,
    );
  let remaining = maxChars;
  return scored
    .filter((x) => {
      if (x.m.text.length > remaining) return false;
      remaining -= x.m.text.length;
      return true;
    })
    .slice(0, 6)
    .map((x) => x.m);
}
export function budgetHistory(history: Turn[], maxChars: number) {
  const result: Turn[] = [];
  let remaining = maxChars;
  for (const t of [...history].reverse()) {
    if (t.text.length > remaining) break;
    remaining -= t.text.length;
    result.unshift(t);
  }
  return result;
}
