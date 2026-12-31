import type { EmotionVector } from './emotions.js';
import type { Style } from './style.js';
import { utteranceIntent } from './utterance-intent.js';
export function emotionExpression(vector: EmotionVector, text: string) {
  const intent = utteranceIntent(text),
    serious = intent === 'serious',
    ending = intent === 'ending';
  return {
    humor:
      serious || ending || vector.sadness > 40 || vector.tension > 60
        ? 'none'
        : vector.joy > 35 && vector.fatigue < 60
          ? 'light context-appropriate'
          : 'restrained',
    questions:
      serious || ending || vector.fatigue > 65
        ? 'only when essential; none after ending'
        : 'at most one useful question',
    vocabulary: serious
      ? 'calm sincere plain wording'
      : vector.irritation > 30
        ? 'patient courteous wording; no blame'
        : vector.calm > 70
          ? 'quiet unhurried wording'
          : 'natural everyday wording',
    length:
      vector.fatigue > 65
        ? 'prefer concise wording unless explicit detail or length is chosen'
        : 'follow current explicit length and context',
    emoji:
      serious || ending ? 'minimal, no exaggerated reactions' : 'follow chosen emoji frequency',
  };
}
export function emotionStyle(
  style: Style,
  explicitLength: boolean,
  text: string,
  vector: EmotionVector,
): Style {
  return !explicitLength && vector.fatigue > 65 && !/자세히|상세히|구체적으로|단계별/u.test(text)
    ? { ...style, length: 'short' }
    : style;
}
export function emotionPolish(text: string, input: string) {
  if (utteranceIntent(input) !== 'serious' || /```|`|https?:\/\//u.test(text)) return text;
  const clean = text.replace(/[ㅋㅎ]{2,}/gu, '');
  const withoutEmoji = [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(clean)]
    .filter((g) => !/\p{Extended_Pictographic}/u.test(g.segment))
    .map((g) => g.segment)
    .join('');
  return (
    withoutEmoji
      .trim()
      .replace(/^대박[!.\s]+/u, '')
      .replace(/ {2,}/gu, ' ')
      .trim() || '차분히 이야기할게.'
  );
}
