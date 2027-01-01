import { useEffect, useState } from 'react';
import { api, errorText, type User } from './api.js';
import { mayManageRoom, type Room } from './Workspace.js';
import { useTimezone } from './Timezone.js';
const labels: { [key: string]: string } = {
  joy: '기쁨',
  sadness: '슬픔',
  surprise: '놀람',
  embarrassment: '당황',
  tension: '긴장',
  anticipation: '기대',
  irritation: '짜증',
  calm: '평온',
  fatigue: '피로',
  interest: '흥미',
};
export function EmotionPanel({ room, user }: { room: Room; user: User }) {
  const [state, setState] = useState<{
      characterId: string;
      segment: string;
      updatedAt: number;
      emotions: { [key: string]: number };
    }>(),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [version, setVersion] = useState(0),
    [busy, setBusy] = useState(false),
    timezone = useTimezone();
  useEffect(() => {
    const abort = new AbortController();
    setState(undefined);
    void api<NonNullable<typeof state>>(`/rooms/${room.id}/state`, 'GET', undefined, abort.signal)
      .then(setState)
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => abort.abort();
  }, [room.id, room.characterId, room.revision, version]);
  async function reset() {
    setBusy(true);
    try {
      const result = await api<NonNullable<typeof state>>(
        `/rooms/${room.id}/state/reset`,
        'POST',
        {},
      );
      setState(result);
      setNotice('설정을 반영했어요. 현재 구간 상태를 초기화했어요.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card">
      <h2>가상 캐릭터의 일시적 상태</h2>
      <p>현재 캐릭터·방·대화 구간에만 적용해요. 사용자의 심리 상태를 뜻하지 않아요.</p>
      {state && (
        <>
          <small>
            {state.characterId} ·{' '}
            {new Date(state.updatedAt).toLocaleString('ko-KR', { timeZone: timezone })}
          </small>
          <div className="emotion-grid">
            {Object.entries(state.emotions).map(([key, value]) => (
              <label key={key}>
                {labels[key] ?? key} · {value.toFixed(1)}
                <meter aria-label={labels[key] ?? key} min={0} max={100} value={value} />
              </label>
            ))}
          </div>
        </>
      )}
      <button onClick={() => setVersion((v) => v + 1)}>상태 새로고침</button>
      {mayManageRoom(user, room) && (
        <button disabled={busy} onClick={() => void reset()}>
          현재 구간 상태 초기화
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
