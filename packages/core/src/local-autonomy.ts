import { utteranceIntent } from './utterance-intent.js';
import type { AutonomyInput, AutonomyPort } from './autonomy.js';
import type { Decision } from './types.js';
import { conversationTarget } from './conversation-target.js';
import { terms } from './search.js';
import { withResponseBehavior } from './response-behavior.js';
export interface LocalAssessment {
  decision: Decision;
  score: number;
  ambiguous: boolean;
  factors: {
    interest: number;
    continuity: number;
    initiative: number;
    question: number;
    density: number;
    recency: number;
  };
}
export function scoreParticipation(input: AutonomyInput): LocalAssessment {
  const { event, context, character } = input;
  const factors = {
    interest: 0,
    continuity: 0,
    initiative: 0,
    question: 0,
    density: 0,
    recency: 0,
  };
  const ignored = (reasonCode: string): LocalAssessment => ({
    decision: { action: 'ignore', reasonCode, score: 0 },
    score: 0,
    ambiguous: false,
    factors,
  });
  if (event.bot || !['message', 'audio'].includes(event.kind))
    return ignored('invalid_autonomous_input');
  const target = conversationTarget(input);
  if (target.kind === 'human') return ignored(target.reasonCode);
  if (!context.currentTerms.length || ['noise', 'shift'].includes(context.topic.relation))
    return ignored('no_relevant_topic');
  const excluded = new Set([
    ...terms(character.name),
    ...terms(character.id),
    ...character.aliases.flatMap((alias) => [...terms(alias)]),
  ]);
  const interests = new Set(
    character.interests
      .flatMap((interest) => [...terms(interest)])
      .filter((term) => !excluded.has(term)),
  );
  const matches = context.currentTerms.filter((term) => interests.has(term)).length;
  const lastHuman = context.history.filter((turn) => turn.role === 'user').at(-1);
  const followup =
    lastHuman?.speakerId === context.speakerId &&
    context.elapsedSinceHumanMs !== null &&
    context.elapsedSinceHumanMs < 90000 &&
    ['continue', 'answer'].includes(context.topic.relation);
  if (!matches && !followup && context.topic.score === 0) return ignored('unrelated_conversation');
  factors.interest = matches ? Math.min(60, 30 + matches * 15) : 0;
  factors.continuity = followup ? 60 : Math.round(context.topic.score * 25);
  factors.initiative =
    character.traits.initiative * 0.2 +
    (character.traits.sociability - 50) * 0.08 -
    (character.traits.shyness - 50) * 0.08;
  factors.question = /[?？]|(?:어떻게|왜|얼마|언제|뭐|누가)/u.test(event.text) ? 10 : 0;
  factors.density = -Math.min(40, context.humanMessagesPerMinute * 3);
  factors.recency =
    followup || context.elapsedSinceBotMs === null
      ? 0
      : context.elapsedSinceBotMs < 30000
        ? -25
        : context.elapsedSinceBotMs < 600000
          ? -10
          : 0;
  const score = Math.max(
    0,
    Math.min(100, Math.round(Object.values(factors).reduce((sum, value) => sum + value, 0))),
  );
  return {
    score,
    factors,
    ambiguous: score >= 40 && score < 55,
    decision: {
      action: score >= 55 ? 'reply' : 'ignore',
      reasonCode:
        score >= 55
          ? followup
            ? 'local_followup'
            : 'local_relevant_join'
          : 'local_insufficient_score',
      score,
    },
  };
}
export class LocalAutonomy implements AutonomyPort {
  evaluate(input: AutonomyInput): Decision {
    if (utteranceIntent(input.event.text) === 'ending')
      return { action: 'ignore', behavior: 'IGNORE', reasonCode: 'conversation_ending' };
    const lastHuman = input.context.history.filter((turn) => turn.role === 'user').at(-1);
    if (
      conversationTarget(input).kind !== 'human' &&
      lastHuman?.speakerId === input.context.speakerId &&
      input.context.history.at(-1)?.role === 'assistant' &&
      /^(?:고마워|감사합니다|확인|ㅇㅋ|thanks|ok)[.!\s]*$/iu.test(input.event.text)
    )
      return (input.style?.emoji ?? input.character.style.emoji) === 0
        ? { action: 'ignore', behavior: 'IGNORE', reasonCode: 'reaction_disabled' }
        : {
            action: 'react' as const,
            behavior: 'REACT' as const,
            reasonCode: 'local_acknowledgement',
            score: 100,
          };
    const result = scoreParticipation(input);
    if (result.decision.action === 'ignore') return withResponseBehavior(result.decision);
    const length = input.style?.length ?? input.character.style.length;
    const behavior: Decision['behavior'] =
      result.decision.reasonCode === 'local_followup' &&
      !input.character.language.replyHabits.includes('avoid_questions')
        ? 'FOLLOW_UP'
        : length === 'short' || (result.score < 70 && length !== 'rich')
          ? 'SHORT_REPLY'
          : 'JOIN';
    return { ...result.decision, behavior };
  }
}
