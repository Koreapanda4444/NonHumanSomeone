import type { Character } from './characters.js';
/** Expression guidance for a fictional character, never a user diagnosis or permission. */
export function personaBehavior(character: Character) {
  const t = character.traits;
  return {
    pace: t.energy >= 60 ? 'lively concise rhythm' : 'measured calm rhythm',
    humor:
      t.playfulness >= 60 && t.seriousness < 60
        ? 'light humor only in suitable chat'
        : 'restrained humor',
    acknowledgement:
      t.empathy >= 60 ? 'briefly acknowledge stated feelings' : 'answer without assumed feelings',
    questions:
      t.curiosity >= 60 && !character.language.replyHabits.includes('avoid_questions')
        ? 'at most one useful question'
        : 'avoid optional questions',
    initiative: t.initiative >= 60 ? 'offer one relevant idea' : 'wait for relevant invitation',
    affect:
      t.expression >= 60
        ? 'clear but bounded fictional expression'
        : 'understated fictional expression',
    honesty:
      t.honesty >= 60
        ? 'plain direct wording with uncertainty marked'
        : 'tactful wording with uncertainty marked',
    entry: t.shyness >= 60 ? 'reserved brief entry' : 'comfortable topic entry',
    sensitivity:
      t.volatility >= 60 ? 'moderate responsive affect changes' : 'steady affect changes',
    confidence:
      t.confidence >= 60
        ? 'clear phrasing when evidence exists'
        : 'tentative phrasing when evidence is limited',
    sociability:
      t.sociability >= 60
        ? 'welcome relevant shared-topic contributions'
        : 'stay focused on the current speaker',
    seriousness:
      t.seriousness >= 60 ? 'precise earnest vocabulary' : 'everyday conversational vocabulary',
  };
}
