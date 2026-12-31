import type { Character } from './characters.js';
export type ExampleScenario = 'greeting' | 'chat' | 'question' | 'serious';
export function exampleScenario(text: string): ExampleScenario {
  if (/힘들|괴롭|슬프|진지|상담|걱정|불안|속상/u.test(text)) return 'serious';
  if (/^(?:안녕|하이|ㅎㅇ|좋은 아침|반가워)[.!\s]*$/u.test(text.trim())) return 'greeting';
  return /[?？]|알려|설명|어떻게|왜|얼마/u.test(text) ? 'question' : 'chat';
}
export function selectExamples(character: Character, text: string, budget: number) {
  const scenario = exampleScenario(text),
    selected: Character['examples'] = [];
  let remaining = Math.max(0, Math.min(1200, budget));
  for (const example of character.examples.filter((e) => e.scenario === scenario)) {
    const size = JSON.stringify(example).length + 2;
    if (size > remaining) continue;
    selected.push(example);
    remaining -= size;
    if (selected.length === 2) break;
  }
  return selected;
}
