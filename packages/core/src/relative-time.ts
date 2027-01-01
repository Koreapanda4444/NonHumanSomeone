import { localParts, timezoneSchema } from './timezones.js';
export function localCandidates(local: string, timezone: string) {
  const match = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return [];
  const [, y, m, d, h, min] = match,
    numbers = [y, m, d, h, min].map(Number),
    stamp = Date.UTC(numbers[0]!, numbers[1]! - 1, numbers[2]!, numbers[3]!, numbers[4]!);
  if (!Number.isFinite(stamp)) return [];
  const candidates: number[] = [];
  for (let offset = -14 * 60; offset <= 14 * 60; offset += 15) {
    const instant = stamp + offset * 60000,
      parts = localParts(instant, timezone);
    if (
      parts.year === y &&
      parts.month === m &&
      parts.day === d &&
      parts.hour === h &&
      parts.minute === min &&
      parts.second === '00'
    )
      candidates.push(instant);
  }
  return [...new Set(candidates)].sort((a, b) => a - b);
}
export function parseRelativeTime(text: string, referenceAt: number, zone: string) {
  const timezone = timezoneSchema.parse(zone),
    parts = localParts(referenceAt, timezone),
    today = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day))),
    normal = text.trim();
  const reasons: string[] = [];
  let date: Date | undefined;
  const explicit = normal.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (explicit) {
    date = new Date(Date.UTC(Number(explicit[1]), Number(explicit[2]) - 1, Number(explicit[3])));
    if (date.toISOString().slice(0, 10) !== explicit[0]) reasons.push('invalid_date');
  } else if (/다음\s*주/u.test(normal)) {
    const weekday = normal.match(/다음\s*주\s*([월화수목금토일])(?:요일)?/u);
    if (!weekday) reasons.push('weekday_required');
    else {
      const index = '월화수목금토일'.indexOf(weekday[1]!);
      date = new Date(today.getTime() + (7 - ((today.getUTCDay() + 6) % 7) + index) * 86400000);
    }
  } else {
    const day = /모레/u.test(normal)
      ? 2
      : /내일/u.test(normal)
        ? 1
        : /어제/u.test(normal)
          ? -1
          : /오늘/u.test(normal)
            ? 0
            : undefined;
    if (day === undefined) reasons.push('date_required');
    else date = new Date(today.getTime() + day * 86400000);
  }
  let hour: number | undefined,
    minute = 0;
  const time =
    normal.match(/(?:(오전|오후|아침|저녁|밤|새벽)\s*)?(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분)?/u) ??
    normal.match(/(?:(오전|오후)\s*)?(\d{1,2}):(\d{2})/u);
  if (time) {
    const hint = time[1],
      raw = Number(time[2]);
    minute = Number(time[3] ?? 0);
    hour = raw;
    if (minute > 59 || raw > 23) reasons.push('invalid_clock');
    if (hint) {
      if (raw < 1 || raw > 12) reasons.push('invalid_meridiem_clock');
      if (hint === '오후' || hint === '저녁' || hint === '밤') hour = (raw % 12) + 12;
      else hour = raw % 12;
      if (hint === '밤' && raw === 12) reasons.push('night_midnight_date_ambiguous');
      if (hint === '저녁' && hour < 17) reasons.push('period_clock_conflict');
      if (hint === '아침' && (hour < 5 || hour > 11)) reasons.push('period_clock_conflict');
    } else if (raw > 0 && raw <= 12 && !time[2]?.startsWith('0')) reasons.push('meridiem_required');
  } else if (/정오/u.test(normal)) hour = 12;
  else if (/자정/u.test(normal)) hour = 0;
  else reasons.push('exact_time_required');
  const suggestedLocal =
    date && hour !== undefined
      ? date.toISOString().slice(0, 10) +
        'T' +
        String(hour).padStart(2, '0') +
        ':' +
        String(minute).padStart(2, '0')
      : null;
  const candidatesUTC =
    suggestedLocal && !reasons.length ? localCandidates(suggestedLocal, timezone) : [];
  if (suggestedLocal && !reasons.length) {
    if (candidatesUTC.length === 0) reasons.push('nonexistent_local_time');
    else if (candidatesUTC.length > 1) reasons.push('ambiguous_local_time');
    else if (candidatesUTC[0]! <= referenceAt) reasons.push('past_or_present');
  }
  return {
    timezone,
    referenceAt,
    suggestedLocal,
    candidatesUTC,
    dueAt: reasons.length ? null : (candidatesUTC[0] ?? null),
    needsConfirmation: true,
    reasons,
    status: reasons.length
      ? reasons.some((r) => r.startsWith('invalid') || r === 'nonexistent_local_time')
        ? 'invalid'
        : 'ambiguous'
      : 'exact',
  };
}
