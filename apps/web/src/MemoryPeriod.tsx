import { useState } from 'react';
import { localCandidates } from '../../../packages/core/src/relative-time.js';
import { localParts } from '../../../packages/core/src/timezones.js';
export function localDateTime(at: number, timezone: string) {
  const p = localParts(at, timezone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export function MemoryPeriod({
  memory,
  timezone,
  onSave,
}: {
  memory: { id: string; expiresAt: number; pinned: boolean; importance?: number };
  timezone: string;
  onSave: (value: { expiresAt?: number; importance: number }) => Promise<unknown>;
}) {
  const [expiry, setExpiry] = useState(
      memory.pinned ? '' : localDateTime(memory.expiresAt, timezone),
    ),
    [importance, setImportance] = useState(memory.importance ?? 50),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function save() {
    setError('');
    let expiresAt: number | undefined;
    if (!memory.pinned) {
      const times = localCandidates(expiry, timezone);
      if (times.length !== 1 || times[0]! <= Date.now()) {
        setError('선택한 시간대에서 유효한 미래 만료 시각이 필요해요.');
        return;
      }
      expiresAt = times[0];
    }
    setBusy(true);
    try {
      await onSave({ expiresAt, importance });
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>기간과 중요도 설정</summary>
      <small>{timezone} 기준 · 중요도와 출처 신뢰도는 별개예요.</small>
      {!memory.pinned && (
        <label>
          기억 만료일
          <input
            aria-label="기억 만료일"
            type="datetime-local"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          />
        </label>
      )}
      <label>
        기억 중요도
        <input
          type="number"
          min={0}
          max={100}
          step={1}
          value={importance}
          onChange={(e) => setImportance(Number(e.target.value))}
        />
      </label>
      <button disabled={busy} onClick={() => void save()}>
        기간·중요도 저장
      </button>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
