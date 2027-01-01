import { useEffect, useRef, useState } from 'react';
import { api, errorText } from './api.js';
import type { Room } from './Workspace.js';
interface Snapshot {
  mode: { mode: string; source: string };
  override: { mode: string } | null;
  window: { windowMs: number; source: string };
  windowOverride: number | null;
  targets: { mode: 'all' | 'selected'; actorIds: string[]; source: string };
  targetsOverride: { mode: 'all' | 'selected'; actorIds: string[] } | null;
  limits: {
    minIntervalMs: number;
    roomHourly: number;
    guildHourly: number;
    maxConsecutive: number;
  };
  limitsOverride: unknown;
  personal: { automatic: boolean; targetAllowed: boolean; overrides: { [scope: string]: boolean } };
  mayManage: boolean;
  affectedRooms: { id: string | null; name: string }[];
}
export function ParticipationPanel({ room }: { room: Room }) {
  const [snapshot, setSnapshot] = useState<Snapshot>(),
    [mode, setMode] = useState('inherit'),
    [seconds, setSeconds] = useState(''),
    [targetsMode, setTargetsMode] = useState('inherit'),
    [targets, setTargets] = useState<string[]>([]),
    [members, setMembers] = useState<{ userId: string }[]>([]),
    [directory, setDirectory] = useState<{ id: string; name: string }[]>([]),
    [limits, setLimits] = useState({ minIntervalMs: 600000, roomHourly: 6, maxConsecutive: 1 }),
    [inheritLimits, setInheritLimits] = useState(true),
    [scope, setScope] = useState('room'),
    [automatic, setAutomatic] = useState(true),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [version, setVersion] = useState(0),
    [dirty, setDirty] = useState(false);
  const editEpoch = useRef(0),
    readAbort = useRef<AbortController | undefined>(undefined);
  function markDirty() {
    editEpoch.current++;
    readAbort.current?.abort();
    setDirty(true);
  }
  function apply(s: Snapshot) {
    setDirty(false);
    setSnapshot(s);
    setMode(s.override?.mode ?? 'inherit');
    setSeconds(s.windowOverride === null ? '' : String(s.windowOverride / 1000));
    setTargetsMode(s.targetsOverride?.mode ?? 'inherit');
    setTargets(s.targetsOverride?.actorIds ?? s.targets.actorIds);
    setLimits(s.limits);
    setInheritLimits(s.limitsOverride === null);
    setAutomatic(s.personal.overrides[scope] ?? s.personal.automatic);
  }
  useEffect(() => {
    const abort = new AbortController(),
      epoch = editEpoch.current;
    readAbort.current = abort;
    void Promise.all([
      api<Snapshot>(`/rooms/${room.id}/participation`, 'GET', undefined, abort.signal),
      api<typeof members>(`/rooms/${room.id}/members`, 'GET', undefined, abort.signal),
      api<typeof directory>('/directory', 'GET', undefined, abort.signal),
    ])
      .then(([s, m, d]) => {
        if (abort.signal.aborted || epoch !== editEpoch.current) return;
        apply(s);
        setMembers(m);
        setDirectory(d);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => abort.abort();
  }, [room.id, version]);
  useEffect(() => {
    if (dirty || busy) return;
    const timer = setInterval(() => setVersion((v) => v + 1), 5000);
    return () => clearInterval(timer);
  }, [dirty, busy]);
  async function save() {
    readAbort.current?.abort();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      apply(
        await api<Snapshot>(`/rooms/${room.id}/participation`, 'PATCH', {
          mode: mode === 'inherit' ? null : mode,
          followupWindowMs: seconds === '' ? null : Number(seconds) * 1000,
          targets:
            targetsMode === 'inherit'
              ? null
              : { mode: targetsMode, actorIds: targetsMode === 'selected' ? targets : [] },
          limits: inheritLimits
            ? null
            : {
                minIntervalMs: limits.minIntervalMs,
                roomHourly: limits.roomHourly,
                maxConsecutive: limits.maxConsecutive,
              },
        }),
      );
      setNotice('방별 참여 설정을 저장했어요. 표시된 방과 상속 스레드에 적용했어요.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function personal(inherit = false) {
    readAbort.current?.abort();
    setBusy(true);
    setError('');
    try {
      const value = await api<Snapshot['personal']>(
        `/rooms/${room.id}/participation/preference`,
        'PATCH',
        { scope, ...(inherit ? {} : { automatic }) },
      );
      setSnapshot((s) => (s ? { ...s, personal: value } : s));
      setAutomatic(value.overrides[scope] ?? value.automatic);
      setDirty(false);
      setNotice('내 자동 참여 설정을 저장했어요. 상위 거부와 방의 허용 대상 제한은 유지돼요.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card participation-panel">
      <h2>방별 참여 설정</h2>
      <p>
        {room.name} · 현재 {snapshot?.mode.mode ?? '읽는 중'} · 상속 출처{' '}
        {snapshot?.mode.source ?? '미확인'}
      </p>
      <p>
        후속 발언 {snapshot ? snapshot.window.windowMs / 1000 : '–'}초 ({snapshot?.window.source}) ·
        허용 대상 출처 {snapshot?.targets.source}
      </p>
      <button disabled={busy} onClick={() => setVersion((v) => v + 1)}>
        참여 설정 새로고침
      </button>
      {snapshot?.mayManage && (
        <fieldset disabled={busy} onChangeCapture={markDirty}>
          <legend>이 방의 재정의</legend>
          <p>
            저장 시 영향을 받는 범위: {snapshot.affectedRooms.map((r) => r.name).join(', ')}. 플랫폼
            허용 목록과 상위 OFF 설정을 넘어 응답을 켜지 않아요.
          </p>
          <label>
            방 참여 모드
            <select
              aria-label="방 참여 모드"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
            >
              <option value="inherit">상속</option>
              {['OFF', 'MENTION', 'CONVERSATION', 'AUTO', 'ALWAYS'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            후속 발언 허용 시간 (초, 비우면 상속)
            <input
              aria-label="후속 발언 허용 시간"
              type="number"
              min={1}
              max={600}
              value={seconds}
              onChange={(e) => setSeconds(e.target.value)}
            />
          </label>
          <label>
            자동 참여 허용 대상
            <select
              aria-label="자동 참여 허용 대상"
              value={targetsMode}
              onChange={(e) => setTargetsMode(e.target.value)}
            >
              <option value="inherit">상속</option>
              <option value="all">이 방의 모든 참여자</option>
              <option value="selected">선택한 참여자만</option>
            </select>
          </label>
          {targetsMode === 'selected' &&
            members.map((m) => (
              <label className="check-label" key={m.userId}>
                <input
                  type="checkbox"
                  checked={targets.includes(m.userId)}
                  onChange={(e) =>
                    setTargets((current) =>
                      e.target.checked
                        ? [...current, m.userId]
                        : current.filter((id) => id !== m.userId),
                    )
                  }
                />
                {directory.find((d) => d.id === m.userId)?.name ?? '플랫폼 참여자'} · {m.userId}
              </label>
            ))}
          <small>
            선택한 대상의 자동 참여만 허용해요. 실제 멘션·답글은 유지되며, 이름 호출과 플랫폼 접근
            권한은 추가하지 않아요.
          </small>
          <label className="check-label">
            <input
              type="checkbox"
              checked={inheritLimits}
              onChange={(e) => setInheritLimits(e.target.checked)}
            />
            참여 빈도 상속
          </label>
          {!inheritLimits && (
            <div className="form-grid">
              <label>
                최소 자동 발언 간격 (초)
                <input
                  type="number"
                  min={0}
                  max={3600}
                  value={limits.minIntervalMs / 1000}
                  onChange={(e) =>
                    setLimits({ ...limits, minIntervalMs: Number(e.target.value) * 1000 })
                  }
                />
              </label>
              <label>
                방별 시간당 자동 참여
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={limits.roomHourly}
                  onChange={(e) => setLimits({ ...limits, roomHourly: Number(e.target.value) })}
                />
              </label>
              <label>
                연속 자동 참여 상한
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={limits.maxConsecutive}
                  onChange={(e) => setLimits({ ...limits, maxConsecutive: Number(e.target.value) })}
                />
              </label>
            </div>
          )}
          <p>
            최종 상한: 시간당 {snapshot.limits.roomHourly}건 / 서버 {snapshot.limits.guildHourly}건.
            서버보다 엄격한 값이 적용돼요.
          </p>
          <button onClick={() => void save()}>방 참여 설정 저장</button>
        </fieldset>
      )}
      <fieldset disabled={busy || !snapshot} onChangeCapture={markDirty}>
        <legend>나에 대한 자동 참여</legend>
        <label>
          개인 참여 설정 범위
          <select
            aria-label="개인 참여 설정 범위"
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              setAutomatic(
                snapshot?.personal.overrides[e.target.value] ??
                  snapshot?.personal.automatic ??
                  true,
              );
            }}
          >
            <option value="room">이 방</option>
            {room.guildId && <option value="guild">이 Discord 서버</option>}
            <option value="global">내 모든 연결 계정</option>
          </select>
        </label>
        <p>
          저장 전 범위:{' '}
          {scope === 'global'
            ? '내 모든 연결 계정과 방'
            : scope === 'guild'
              ? '현재 Discord 서버의 내 발언'
              : '현재 방의 내 발언'}{' '}
          · 최종 자동 참여 {snapshot?.personal.automatic ? '허용' : '차단'}
          {snapshot?.personal.targetAllowed === false ? ' (방의 허용 대상에서 제외됨)' : ''}
        </p>
        <label className="check-label">
          <input
            type="checkbox"
            checked={automatic}
            onChange={(e) => setAutomatic(e.target.checked)}
          />
          이 방에서 나에 대한 자동 참여 허용
        </label>
        <button onClick={() => void personal()}>내 자동 참여 설정 저장</button>
        <button onClick={() => void personal(true)}>
          {scope === 'room' ? '이 방의 개인 설정 초기화' : '선택한 범위의 개인 설정 상속'}
        </button>
      </fieldset>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
