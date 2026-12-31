import type { Style } from './style.js';
import { utteranceIntent } from './utterance-intent.js';
export function adaptiveStyle(
  style: Style,
  explicitLength: boolean,
  text: string,
  recentHumanText: string[] = [],
): Style {
  if (explicitLength) return { ...style };
  if (/자세히|상세히|구체적으로|단계별|긴\s*설명/u.test(text)) return { ...style, length: 'rich' };
  if (/짧게|간단히|한\s*(?:줄|문장)/u.test(text)) return { ...style, length: 'short' };
  const intent = utteranceIntent(text),
    last = recentHumanText.slice(-4),
    average = last.length ? last.reduce((n, t) => n + t.length, 0) / last.length : 100;
  if (
    ['greeting', 'acknowledgement', 'ending'].includes(intent) ||
    (average < 24 && text.length < 40 && intent !== 'question')
  )
    return { ...style, length: 'short' };
  return { ...style };
}
