const slang: Record<string, string> = {
  ㅇㅇ: '응',
  ㄴㄴ: '아니',
  ㄱㅊ: '괜찮아',
  ㄱㄱ: '진행하자',
  ㅎㅇ: '안녕',
  ㅂㅂ: '잘가',
  ㄳ: '고마워',
  ㅈㅅ: '미안',
  어케: '어떻게',
  머해: '뭐해',
  겜: '게임',
  플젝: '프로젝트',
  몰겟: '모르겠',
};
/** Interpretation only: preserve the submitted message, commands, mentions, code and URLs. */
export function interpretKorean(text: string) {
  if (text.trimStart().startsWith('!') || text.trimStart().startsWith('/')) return text;
  return text
    .split(
      /(```[\s\S]*?(?:```|$)|`[^`\n]*(?:`|(?=\n)|$)|https?:\/\/[^\s<>]+|<[@#][^>]+>|@[\p{L}\p{N}_]+)/gu,
    )
    .map((part, index) =>
      index % 2
        ? part
        : part
            .replace(/[ㅋ]{3,}/gu, 'ㅋㅋ')
            .replace(/[ㅎ]{3,}/gu, 'ㅎㅎ')
            .replace(/됬/gu, '됐')
            .replace(/[가-힣ㄱ-ㅎ]+/gu, (word) => slang[word] ?? word),
    )
    .join('');
}
