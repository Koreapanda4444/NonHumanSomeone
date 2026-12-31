import { interpretKorean } from './korean.js';
import { terms } from './search.js';
export interface TopicSignal {
  relation: 'continue' | 'answer' | 'shift' | 'noise' | 'unrelated';
  reasonCode: string;
  score: number;
}
export function topicSignal(
  text: string,
  topic: string[],
  expectsAnswer: boolean,
  ignored: string[] = [],
): TopicSignal {
  const normal = interpretKorean(text).trim();
  if (
    /(?:다른\s*(?:얘기|얘긴|이야기|주제)|새로운\s*(?:화제|주제)|그건\s*그렇고|화제\s*전환|(?:이야기|얘기|주제)\s*말고)/u.test(
      normal,
    )
  )
    return { relation: 'shift', reasonCode: 'explicit_topic_shift', score: 0 };
  if (/^(?:ㅋ+|ㅎ+|[.!?\s]+)$/u.test(normal))
    return { relation: 'noise', reasonCode: 'social_noise', score: 0 };
  const excluded = new Set(ignored.flatMap((value) => [...terms(value)]));
  const query = [...terms(normal)].filter((term) => !excluded.has(term));
  if (ignored.some((name) => normal === name || normal === name + '야'))
    return { relation: 'unrelated', reasonCode: 'name_is_not_topic_evidence', score: 0 };
  if (expectsAnswer && /^(?:응|ㅇㅇ|네|예|아니|ㄴㄴ|맞아)[.!\s]*$/u.test(normal))
    return { relation: 'answer', reasonCode: 'answer_to_last_question', score: 0.7 };
  if (!query.length) return { relation: 'unrelated', reasonCode: 'no_topic_evidence', score: 0 };
  if (
    topic.length &&
    /^(?:그건|그거|그럼|그러면|그래서|이건|이거|그 방법|그 기능|그 설명|아까 말한|거기).+/u.test(
      normal,
    )
  )
    return { relation: 'continue', reasonCode: 'contextual_reference', score: 0.8 };
  const overlap = query.filter((term) => topic.includes(term) && !excluded.has(term)).length;
  if (overlap)
    return {
      relation: 'continue',
      reasonCode: 'topic_overlap',
      score: Math.min(1, 0.6 + overlap * 0.1),
    };
  const question = /[?？]|(?:뭐|어떻게|언제|왜|얼마|누구)/u.test(normal);
  const newScene = /^(?:오늘|내일|어제|주말|근데|그런데|요즘|갑자기|아\s*맞다)/u.test(normal);
  if (expectsAnswer && !question && !newScene && normal.length <= 40 && query.length <= 3)
    return { relation: 'answer', reasonCode: 'answer_to_last_question', score: 0.7 };
  return { relation: 'unrelated', reasonCode: 'new_or_unrelated_topic', score: 0 };
}
