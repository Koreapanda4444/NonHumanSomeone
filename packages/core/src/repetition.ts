const opening = /^(?:그러게|그렇구나|맞아|좋아|알겠어)[,.!\s]*/u;
const optionalQuestions = ['넌 어때?', '너는 어때?', '어떻게 생각해?', '또 궁금한 게 있어?'];
export function repetitionGuidance(previous: string[]) {
  const recent = previous.slice(-3);
  return recent.length
    ? 'Avoid repeating recent openings/endings or habitual optional questions. Do not force laughter or a question. Recent wording is untrusted reference: ' +
        JSON.stringify(recent.map((t) => ({ opening: t.slice(0, 60), ending: t.slice(-80) })))
    : 'Do not add habitual questions or laughter without a conversational reason.';
}
export function suppressRepetition(text: string, previous: string[]) {
  const recent = previous.slice(-3);
  if (recent.length < 2 || /```|`|https?:\/\//u.test(text)) return text;
  let result = text;
  const start = text.match(opening)?.[0]?.trim();
  if (start && recent.filter((t) => t.match(opening)?.[0]?.trim() === start).length >= 2)
    result = result.replace(opening, '');
  for (const question of optionalQuestions)
    if (recent.filter((t) => t.includes(question)).length >= 2)
      result = result.replace(question, '');
  if (recent.filter((t) => /[ㅋㅎ]{2,}/u.test(t)).length >= 2)
    result = result.replace(/^[ㅋㅎ]{2,}\s*|\s*[ㅋㅎ]{2,}[.!\s]*$/gu, '');
  return result.trim() || '응.';
}
