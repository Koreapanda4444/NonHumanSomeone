/** Conservative completion heuristic; provider token-stop metadata remains authoritative. */
export function incompleteKorean(text: string) {
  const t = text.trim();
  if (!t) return true;
  if (/^(?:ㅇㅇ|ㄴㄴ|ㅋㅋ+|ㅎㅎ+|응|네|아니|그래|좋아|알겠어|오케이|OK|고마워)[.!\s]*$/iu.test(t))
    return false;
  if ((t.match(/```/gu)?.length ?? 0) % 2) return true;
  if (/```[\s\S]*```\s*$/u.test(t) || /https?:\/\/\S+$/u.test(t)) return false;
  if (/[.!?。！？…]$/u.test(t)) return false;
  return (
    /[,;:]$/u.test(t) ||
    /(?:는데|해서|그러니까|싶고|하며|이고|하려고)$/u.test(t) ||
    /(?:^|\s)(?:나|너무|진짜)$/u.test(t) ||
    /[가-힣]{1,}(?:에게|에서|으로|을|를|은|는|이랑|처럼|보다)$/u.test(t)
  );
}
