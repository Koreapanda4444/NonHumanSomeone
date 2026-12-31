import { interpretKorean } from './korean.js';
export type UtteranceIntent =
  'greeting' | 'chat' | 'joke' | 'question' | 'serious' | 'acknowledgement' | 'ending';
export function utteranceIntent(text: string): UtteranceIntent {
  const t = interpretKorean(text)
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*(?:`|(?=\n)|$)|https?:\/\/\S+/gu, '')
    .trim();
  if (
    /^(?:그만(?:하자)?|이제\s*그만|여기까지|잘\s*(?:자|가)|나갈게|나중에\s*(?:하자|얘기하자)|bye)[.!\s]*$/iu.test(
      t,
    )
  )
    return 'ending';
  if (/힘들|괴롭|슬프|진지|상담|걱정|불안|속상|장례|사고가/u.test(t)) return 'serious';
  if (/^(?:고마워|감사합니다|확인|응|아니|ㅇㅋ|ok|thanks)[.!\s]*$/iu.test(t))
    return 'acknowledgement';
  if (/^(?:안녕|하이|좋은 아침|반가워)[.!\s]*$/u.test(t)) return 'greeting';
  if (/[?？]|알려|설명|어떻게|왜|얼마/u.test(t)) return 'question';
  if (/농담|장난|ㅋㅋ|ㅎㅎ/u.test(t)) return 'joke';
  return 'chat';
}
export function intentGuidance(text: string) {
  const intent = utteranceIntent(text);
  return (
    `Utterance intent=${intent}. ` +
    (intent === 'serious'
      ? 'Use calm sincere wording. Suppress humor, teasing and exaggerated emoji; do not diagnose the user.'
      : intent === 'ending'
        ? 'Briefly acknowledge the ending. No follow-up question, invitation to return or pressure to keep chatting.'
        : intent === 'acknowledgement'
          ? 'A brief acknowledgement is enough; do not add an unnecessary question.'
          : intent === 'question'
            ? 'Answer the question first; ask for clarification only when required.'
            : intent === 'joke'
              ? 'Light humor is optional and remains subordinate to chosen style.'
              : 'Use a natural context-appropriate response.')
  );
}
export function finishIntentReply(text: string, input: string) {
  if (utteranceIntent(input) !== 'ending') return text;
  // An explicit farewell never becomes a new optional question. Preserve protected payloads.
  if (/```|https?:\/\//u.test(text)) return '편하게 쉬어.';
  return text.replace(/(?:^|(?<=[.!]\s))[^.!?\n]+[?？]/gu, '').trim() || '편하게 쉬어.';
}
