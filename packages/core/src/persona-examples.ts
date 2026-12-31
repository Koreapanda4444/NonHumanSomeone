import { utteranceIntent } from './utterance-intent.js';
import type { Character } from './characters.js';
export type ExampleScenario = 'greeting' | 'chat' | 'question' | 'serious';
export function exampleScenario(text: string): ExampleScenario {
  const intent = utteranceIntent(text);
  return ['greeting', 'question', 'serious'].includes(intent)
    ? (intent as ExampleScenario)
    : 'chat';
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
