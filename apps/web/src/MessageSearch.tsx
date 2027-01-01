import { useState, type FormEvent } from 'react';
import { localCandidates } from '../../../packages/core/src/relative-time.js';
import { api, errorText } from './api.js';
import type { Turn } from './Chat.js';
export function MessageSearch({
  roomId,
  timezone,
  directory,
  onJump,
}: {
  roomId: string;
  timezone: string;
  directory: { id: string; name: string }[];
  onJump: (id: string) => void;
}) {
  const [q, setQ] = useState(''),
    [sender, setSender] = useState(''),
    [from, setFrom] = useState(''),
    [until, setUntil] = useState(''),
    [error, setError] = useState(''),
    [result, setResult] = useState<{
      items: Turn[];
      total: number;
      offset: number;
      limit: number;
    }>(),
    [busy, setBusy] = useState(false);
  async function search(offset = 0, e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({ q, offset: String(offset) });
      if (sender) params.set('sender', sender);
      for (const [key, value] of [
        ['fromAt', from],
        ['untilAt', until],
      ])
        if (value) {
          const times = localCandidates(value!, timezone);
          if (times.length !== 1)
            throw Error('시간대에서 유효하고 모호하지 않은 시각을 선택해 주세요.');
          params.set(key!, String(times[0]));
        }
      setResult(await api(`/rooms/${roomId}/messages/search?${params}`));
    } catch (e) {
      setResult(undefined);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="message-search">
      <summary>메시지 검색</summary>
      <form onSubmit={(e) => void search(0, e)} className="search-fields">
        <label>
          본문 검색
          <input value={q} maxLength={200} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label>
          발신자
          <select aria-label="발신자" value={sender} onChange={(e) => setSender(e.target.value)}>
            <option value="">모든 발신자</option>
            <option value="role:assistant">캐릭터 답변</option>
            {directory.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} · {u.id.slice(-6)}
              </option>
            ))}
          </select>
        </label>
        <label>
          검색 시작
          <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          검색 종료 (미포함)
          <input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
        </label>
        <small>{timezone} 기준 · 현재 방에서 볼 수 있는 원문만 검색</small>
        <button disabled={busy}>{busy ? '검색 중' : '검색 실행'}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {result && (
        <div className="search-results">
          <p role="status">검색 결과 {result.total}건</p>
          {result.items.map((t) => (
            <button key={t.id} onClick={() => onJump(t.id)}>
              <time>{new Date(t.at).toLocaleString('ko-KR', { timeZone: timezone })}</time> ·{' '}
              {t.text}
            </button>
          ))}
          <div className="toolbar">
            <button
              disabled={busy || result.offset === 0}
              onClick={() => void search(Math.max(0, result.offset - result.limit))}
            >
              이전 결과
            </button>
            <button
              disabled={busy || result.offset + result.limit >= result.total}
              onClick={() => void search(result.offset + result.limit)}
            >
              다음 결과
            </button>
          </div>
        </div>
      )}
    </details>
  );
}
