import { FallbackSettings } from './FallbackSettings.js';
import { Budgets } from './Budgets.js';
import { ReactionSettings } from './ReactionSettings.js';
import { localParts } from '../../../packages/core/src/timezones.js';
import { useTimezone } from './Timezone.js';
import type {
  ConversationPreference,
  PreferenceScope,
} from '../../../packages/core/src/conversation-preferences.js';
import { useEffect, useState, useRef, type FormEvent } from 'react';
import { api, errorText, type User } from './api.js';
import { RoomSettings, type Room } from './Workspace.js';
interface Link {
  id: string;
  platform: string;
  status: string;
  expiresAt: number;
  externalId?: string;
  accountId?: string;
}
interface Schedule {
  id: string;
  text: string;
  dueAt: number;
  timezone: string;
  status: string;
  roomId: string;
  kind: 'reminder' | 'followup';
  topic?: string;
  quietStart: string;
  quietEnd: string;
}
interface Device {
  id: string;
  createdAt: number;
  expiresAt: number;
  current: boolean;
}
export function ConnectionsPage({
  user,
  room,
  onChange,
  onLogout,
}: {
  user: User;
  room?: Room;
  onChange: () => void;
  onLogout: () => void;
}) {
  const timezone = useTimezone();
  const [schedulePolicy, setSchedulePolicy] = useState<{
    stopped: boolean;
    reminderDaily: number;
    followupDaily: number;
    quietStart: string;
    quietEnd: string;
    quietReminders: boolean;
  }>();
  const [editingSchedule, setEditingSchedule] = useState<Schedule>();
  const scheduleRequest = useRef(crypto.randomUUID());
  const [ownScope, setOwnScope] = useState<PreferenceScope>('room'),
    [ownPreference, setOwnPreference] = useState<ConversationPreference>({}),
    [ownSnapshot, setOwnSnapshot] = useState<{
      room: ConversationPreference;
      private: ConversationPreference;
    }>({ room: {}, private: {} }),
    [interaction, setInteraction] = useState<{
      count: number;
      firstAt: number | null;
      lastAt: number | null;
    }>();
  const loadOwn = () => {
    if (!room) return;
    const id = room.id;
    void Promise.all([
      api<typeof ownSnapshot>('/rooms/' + id + '/conversation/preference'),
      api<NonNullable<typeof interaction>>('/rooms/' + id + '/conversation/history'),
    ])
      .then(([prefs, history]) => {
        if (activeRoom.current !== id) return;
        setOwnSnapshot(prefs);
        setOwnPreference(prefs[ownScope]);
        setInteraction(history);
      })
      .catch((e) => setError(errorText(e)));
  };
  useEffect(() => {
    setOwnPreference({});
    setInteraction(undefined);
    loadOwn();
  }, [room?.id, room?.characterId, ownScope]);
  const changeOwn = async (clear = false) => {
    if (!room) return;
    try {
      await api(
        '/rooms/' + room.id + '/conversation/preference' + (clear ? '?scope=' + ownScope : ''),
        clear ? 'DELETE' : 'PATCH',
        clear ? undefined : { scope: ownScope, value: ownPreference },
      );
      loadOwn();
      setNotice('내 대화 선호를 반영했어요.');
    } catch (e) {
      setError(errorText(e));
    }
  };
  const [emotionState, setEmotionState] = useState<{
    characterId: string;
    emotions: Record<string, number>;
  }>();
  const loadState = () => {
    if (!room) return;
    const id = room.id;
    void api<NonNullable<typeof emotionState>>('/rooms/' + id + '/state')
      .then((s) => {
        if (activeRoom.current === id) setEmotionState(s);
      })
      .catch((e) => setError(errorText(e)));
  };
  useEffect(() => {
    setEmotionState(undefined);
    loadState();
  }, [room?.id, room?.characterId, room?.revision]);
  const [preference, setPreference] = useState(0);
  const activeRoom = useRef(room?.id);
  activeRoom.current = room?.id;
  const [participationBusy, setParticipationBusy] = useState(false);
  const [participation, setParticipation] = useState<{
    automatic: boolean;
    overrides: Record<string, boolean>;
  }>();
  const [links, setLinks] = useState<Link[]>([]),
    [schedules, setSchedules] = useState<Schedule[]>([]),
    [devices, setDevices] = useState<Device[]>([]),
    [code, setCode] = useState(''),
    [invite, setInvite] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [settings, setSettings] = useState<{
      composition?: {
        frequency: number;
        maxPieces: number;
        gapMs: number;
        immediate: boolean;
        typing: boolean;
      };
      behavior?: { enabled?: boolean; participation?: boolean };
      style?: { value?: { length?: string; address?: string } };
    }>();
  const load = () => {
    void api<NonNullable<typeof schedulePolicy>>('/schedules/policy')
      .then(setSchedulePolicy)
      .catch((e) => setError(errorText(e)));
    void api<{ rating: number }>('/preferences')
      .then((p) => setPreference(p.rating))
      .catch(() => {});
    void Promise.all([
      api<{ links: Link[] }>('/links'),
      api<Schedule[]>('/schedules'),
      api<Device[]>('/sessions'),
    ])
      .then(([l, s, d]) => {
        setLinks(l.links);
        setSchedules(s);
        setDevices(d);
      })
      .catch((e) => setError(errorText(e)));
    if (room) {
      const requestedRoom = room.id;
      void api<NonNullable<typeof participation>>(`/rooms/${room.id}/participation/preference`)
        .then((value) => {
          if (activeRoom.current === requestedRoom) setParticipation(value);
        })
        .catch((e) => setError(errorText(e)));
    }
    if (room)
      void api<typeof settings>(`/rooms/${room.id}/settings`)
        .then(setSettings)
        .catch((e) => setError(errorText(e)));
  };
  useEffect(() => {
    setParticipation(undefined);
    load();
  }, [room?.id]);
  useEffect(() => {
    if (!links.some((l) => ['issued', 'verified'].includes(l.status))) return;
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [links.map((l) => l.status).join(',')]);
  async function change(path: string, method: string, body?: unknown) {
    try {
      const result = await api<Record<string, unknown>>(path, method, body);
      load();
      onChange();
      setNotice('설정을 반영했어요.');
      return result;
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function schedule(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!room) return;
    const data = new FormData(e.currentTarget),
      form = e.currentTarget;
    const result = await change(
      editingSchedule ? '/schedules/' + editingSchedule.id : '/schedules',
      editingSchedule ? 'PATCH' : 'POST',
      {
        roomId: room.id,
        text: String(data.get('text')),
        localTime: String(data.get('time')),
        requestId: scheduleRequest.current,
        timezone: String(data.get('timezone')),
        kind: String(data.get('kind')),
        ...(data.get('kind') === 'followup' ? { topic: String(data.get('topic')).trim() } : {}),
        consent: data.get('consent') === 'on',
        quietStart: String(data.get('quietStart')),
        quietEnd: String(data.get('quietEnd')),
      },
    );
    if (result) {
      form.reset();
      setEditingSchedule(undefined);
      scheduleRequest.current = crypto.randomUUID();
    }
  }
  const roomChange = (value: unknown) => {
    if (room) void change(`/rooms/${room.id}/settings`, 'PATCH', value);
  };
  return (
    <section className="panel feature-page">
      <span className="eyebrow">CONNECTIONS</span>
      <h1>계정과 대화 설정</h1>
      <section className="card">
        <h2>표시 시간대</h2>
        <p>적용 시간대: {timezone}. 시각은 UTC 기준으로 저장해요.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const input = String(new FormData(e.currentTarget).get('timezone'));
            void api('/preferences', 'PATCH', { timezone: input || null })
              .then(() => window.dispatchEvent(new Event('nhs:preferences')))
              .catch((e) => setError(errorText(e)));
          }}
        >
          <label>
            내 시간대
            <input name="timezone" placeholder="Asia/Seoul · 비우면 서버 기본값" />
          </label>
          <button>시간대 저장</button>
        </form>
      </section>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <section className="card">
        <h2>내 표현 설정</h2>
        <label>
          개인 표현 상한
          <select
            value={preference}
            onChange={(e) =>
              void change('/preferences', 'PATCH', { rating: Number(e.target.value) })
            }
          >
            {[0, 12, 15, 17].map((r) => (
              <option key={r} value={r}>
                {r === 0 ? '전체' : r}
              </option>
            ))}
          </select>
        </label>
        <p className="muted">서버·대화방·캐릭터와 내 설정 중 가장 낮은 상한이 적용돼요.</p>
      </section>
      {room && (
        <section className="card">
          <h2>나에 대한 자동 참여</h2>
          <label className="check-label">
            <input
              type="checkbox"
              checked={participation?.automatic ?? true}
              disabled={!participation || participationBusy}
              onChange={(e) => {
                const automatic = e.target.checked,
                  requestedRoom = room.id;
                setParticipation((current) => ({ automatic, overrides: current?.overrides ?? {} }));
                setParticipationBusy(true);
                void change(`/rooms/${room.id}/participation/preference`, 'PATCH', { automatic })
                  .then((value) => {
                    if (value && activeRoom.current === requestedRoom)
                      setParticipation(value as NonNullable<typeof participation>);
                  })
                  .finally(() => setParticipationBusy(false));
              }}
            />
            이 방에서 나에 대한 자동 참여 허용
          </label>
          <p className="muted">
            꺼도 직접 요청에는 응답해요. 상위 개인 거부가 있으면 방 설정으로 덮어쓰지 않아요.
          </p>
          <button
            onClick={() => void change(`/rooms/${room.id}/participation/preference`, 'PATCH', {})}
          >
            이 방의 개인 설정 초기화
          </button>
        </section>
      )}
      <section className="card">
        <h2>계정 연결</h2>
        <p>
          웹에서 코드를 발급하고 본인 DM에서 <code>!link CODE</code>로 확인한 뒤, 이곳에서 정확한
          계정을 최종 확인해 주세요. 연결만으로 기억이 공유되지는 않아요.
        </p>
        <div className="toolbar">
          {['discord', 'instagram'].map((platform) => (
            <button
              key={platform}
              onClick={() => {
                void change('/links', 'POST', { platform }).then((r) => {
                  if (r) setCode(String(r.code));
                });
              }}
            >
              {platform === 'discord' ? 'Discord' : 'Instagram'} 연결 코드
            </button>
          ))}
        </div>
        {code && (
          <div className="code-box">
            <code>{code}</code>
            <button
              onClick={() =>
                void navigator.clipboard
                  .writeText(code)
                  .catch(() => setNotice('코드를 선택해 복사해 주세요.'))
              }
            >
              복사
            </button>
            <span className="muted">5분 후 만료 · 본인 DM에만 입력하세요.</span>
          </div>
        )}
        {links
          .filter((l) => l.status !== 'revoked')
          .map((l) => (
            <div className="card" key={l.id}>
              <div className="toolbar">
                <strong>{l.platform}</strong>
                <span className="badge">
                  {{ issued: 'DM 확인 대기', verified: '웹 최종 확인 대기', active: '연결됨' }[
                    l.status
                  ] ?? l.status}
                </span>
              </div>
              {l.externalId && (
                <p>
                  확인된 계정: {l.externalId} · 수신 계정 {l.accountId}
                </p>
              )}
              {l.status === 'verified' && (
                <button
                  className="primary"
                  onClick={() => {
                    void change(`/links/${l.id}/confirm`, 'POST', {}).then(() => setCode(''));
                  }}
                >
                  이 계정이 맞아요 · 연결
                </button>
              )}
              <button
                onClick={() => {
                  void change(`/links/${l.id}`, 'DELETE').then(() => setCode(''));
                }}
              >
                {l.status === 'active' ? '연결과 공유 해제' : '취소'}
              </button>
            </div>
          ))}
        <p className="muted">
          해제하면 공유 권한과 대기 중인 공유 답변을 중지해요. 이미 외부에 전달된 메시지는 회수되지
          않아요.
        </p>
      </section>
      {room && (
        <section className="card">
          <h2>현재 방 · {room.name}</h2>
          <RoomSettings room={room} user={user} onChange={onChange} />
          {room.ownerId === user.id && (
            <>
              <label>
                대화 이름
                <input
                  defaultValue={room.name}
                  key={room.id + room.name}
                  onBlur={(e) => {
                    if (e.target.value.trim() && e.target.value !== room.name)
                      void change(`/rooms/${room.id}`, 'PATCH', { name: e.target.value });
                  }}
                />
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={settings?.behavior?.enabled !== false}
                  onChange={(e) => roomChange({ enabled: e.target.checked })}
                />
                봇 답장 사용
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={settings?.behavior?.participation ?? false}
                  onChange={(e) => roomChange({ participation: e.target.checked })}
                />
                관련 화제에서 참여 허용 · 공개 채널은 기본 멘션 방식
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={settings?.composition?.immediate ?? true}
                  onChange={(e) => roomChange({ composition: { immediate: e.target.checked } })}
                />
                조각을 즉시 전송
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={settings?.composition?.typing ?? true}
                  onChange={(e) => roomChange({ composition: { typing: e.target.checked } })}
                />
                지원 플랫폼에서 입력 중 표시
              </label>
              <label>
                조각 간격(ms)
                <select
                  value={settings?.composition?.gapMs ?? 0}
                  onChange={(e) => roomChange({ composition: { gapMs: Number(e.target.value) } })}
                >
                  {[0, 300, 700, 1500, 3000].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <div className="form-grid">
                <label>
                  의미별 메시지 나누기 빈도
                  <select
                    value={settings?.composition?.frequency ?? 0}
                    onChange={(e) =>
                      roomChange({ composition: { frequency: Number(e.target.value) } })
                    }
                  >
                    {[0, 25, 50, 100].map((n) => (
                      <option key={n} value={n}>
                        {n}%
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  최대 메시지 수
                  <select
                    value={settings?.composition?.maxPieces ?? 3}
                    onChange={(e) =>
                      roomChange({ composition: { maxPieces: Number(e.target.value) } })
                    }
                  >
                    {[1, 2, 3].map((n) => (
                      <option key={n} value={n}>
                        {n}개
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="form-grid">
                <label>
                  대화 표현 상한
                  <select
                    value={room.rating}
                    onChange={(e) => roomChange({ rating: Number(e.target.value) })}
                  >
                    {[0, 12, 15, 17].map((r) => (
                      <option key={r} value={r}>
                        {r === 0 ? '전체' : r}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  답변 길이
                  <select
                    value={settings?.style?.value?.length ?? 'normal'}
                    onChange={(e) => roomChange({ style: { length: e.target.value } })}
                  >
                    <option value="short">짧게</option>
                    <option value="normal">보통</option>
                    <option value="rich">자세히</option>
                  </select>
                </label>
              </div>
            </>
          )}
        </section>
      )}
      {room && (
        <section className="card">
          <h2>나의 대화 방식</h2>
          <fieldset disabled={!interaction}>
            <label>
              대화 선호 범위
              <select
                aria-label="대화 선호 범위"
                value={ownScope}
                onChange={(e) => {
                  const scope = e.target.value as PreferenceScope;
                  setOwnScope(scope);
                  setOwnPreference(ownSnapshot[scope]);
                }}
              >
                <option value="room">현재 캐릭터 · 이 방</option>
                <option value="private">현재 캐릭터 · 비공개 대화</option>
              </select>
            </label>
            <p>비공개 대화 선호는 그룹 답변에 적용되지 않아요.</p>
            <label>
              나의 호칭
              <input
                value={ownPreference.address ?? ''}
                maxLength={40}
                onChange={(e) => setOwnPreference({ ...ownPreference, address: e.target.value })}
              />
            </label>
            <label>
              나에게 쓰는 말투
              <select
                aria-label="나에게 쓰는 말투"
                value={ownPreference.speech ?? ''}
                onChange={(e) =>
                  setOwnPreference({
                    ...ownPreference,
                    speech: (e.target.value || undefined) as ConversationPreference['speech'],
                  })
                }
              >
                <option value="">기본값</option>
                <option value="casual">반말</option>
                <option value="polite">존댓말</option>
                <option value="mixed">혼합</option>
              </select>
            </label>
            <label>
              내 답변 길이
              <select
                aria-label="내 답변 길이"
                value={ownPreference.length ?? ''}
                onChange={(e) =>
                  setOwnPreference({
                    ...ownPreference,
                    length: (e.target.value || undefined) as ConversationPreference['length'],
                  })
                }
              >
                <option value="">기본값</option>
                <option value="short">짧게</option>
                <option value="normal">보통</option>
                <option value="rich">자세히</option>
              </select>
            </label>
            <label>
              나에게 농담 허용
              <select
                aria-label="나에게 농담 허용"
                value={ownPreference.jokes === undefined ? '' : String(ownPreference.jokes)}
                onChange={(e) =>
                  setOwnPreference({
                    ...ownPreference,
                    jokes: e.target.value === '' ? undefined : e.target.value === 'true',
                  })
                }
              >
                <option value="">기본값</option>
                <option value="true">허용</option>
                <option value="false">제한</option>
              </select>
            </label>
            <button onClick={() => void changeOwn()}>내 대화 선호 저장</button>
            <button onClick={() => void changeOwn(true)}>내 대화 선호 상속</button>
            <p>
              확인된 상호작용 {interaction?.count ?? 0}회 · 최근{' '}
              {interaction?.lastAt
                ? new Date(interaction.lastAt).toLocaleString('ko-KR', { timeZone: timezone })
                : '없음'}
            </p>
            <button
              onClick={() => {
                void api('/rooms/' + room.id + '/conversation/history', 'DELETE')
                  .then(loadOwn)
                  .catch((e) => setError(errorText(e)));
              }}
            >
              내 상호작용 기록 삭제
            </button>
          </fieldset>
        </section>
      )}
      {room && (
        <section className="card">
          <h2>가상 캐릭터의 일시적 상태</h2>
          <p>현재 캐릭터·방·대화 구간에만 적용해요. 사용자의 심리 상태를 뜻하지 않아요.</p>
          <div className="toolbar">
            {Object.entries(emotionState?.emotions ?? {}).map(([key, value]) => (
              <span className="tag" key={key}>
                {
                  (
                    {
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
                    } as Record<string, string>
                  )[key]
                }{' '}
                {value.toFixed(1)}
              </span>
            ))}
          </div>
          <button onClick={loadState}>상태 새로고침</button>
          {room.ownerId === user.id && (
            <button
              onClick={() =>
                void change('/rooms/' + room.id + '/state/reset', 'POST', {}).then(loadState)
              }
            >
              현재 구간 상태 초기화
            </button>
          )}
        </section>
      )}
      <section className="card">
        <h2>예약과 후속 확인</h2>
        {schedulePolicy && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void change('/schedules/policy', 'PUT', schedulePolicy);
            }}
          >
            <p>중지하면 대기 작업을 취소해요. 재시작 때 지난 예약을 몰아서 보내지 않아요.</p>
            <div className="form-grid">
              <label>
                예약 알림 일일 상한
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={schedulePolicy.reminderDaily}
                  onChange={(e) =>
                    setSchedulePolicy({ ...schedulePolicy, reminderDaily: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                후속 확인 일일 상한
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={schedulePolicy.followupDaily}
                  onChange={(e) =>
                    setSchedulePolicy({ ...schedulePolicy, followupDaily: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                조용한 시간 시작
                <input
                  type="time"
                  value={schedulePolicy.quietStart}
                  onChange={(e) =>
                    setSchedulePolicy({ ...schedulePolicy, quietStart: e.target.value })
                  }
                />
              </label>
              <label>
                조용한 시간 끝
                <input
                  type="time"
                  value={schedulePolicy.quietEnd}
                  onChange={(e) =>
                    setSchedulePolicy({ ...schedulePolicy, quietEnd: e.target.value })
                  }
                />
              </label>
            </div>
            <label className="check-label">
              <input
                type="checkbox"
                checked={schedulePolicy.quietReminders}
                onChange={(e) =>
                  setSchedulePolicy({ ...schedulePolicy, quietReminders: e.target.checked })
                }
              />
              예약 알림에도 내 조용한 시간 적용
            </label>
            <button>연락 제한 저장</button>
            <button
              type="button"
              onClick={() =>
                void change('/schedules/policy', 'PUT', {
                  ...schedulePolicy,
                  stopped: !schedulePolicy.stopped,
                })
              }
            >
              {schedulePolicy.stopped ? '새 예약 허용' : '모든 예약 즉시 중지'}
            </button>
            <p role="status">
              {schedulePolicy.stopped ? '예약 중지 중' : '화제별 동의한 예약만 허용'} · 표시 시간대{' '}
              {timezone}
            </p>
          </form>
        )}
        {room && room.kind !== 'temporary' ? (
          <form key={editingSchedule?.id ?? 'new'} onSubmit={(e) => void schedule(e)}>
            <p>
              목적지: {room.name} ({room.platform}) · {editingSchedule ? '예약 수정' : '새 예약'}
            </p>
            <div className="form-grid">
              <label>
                알림 내용
                <input name="text" required maxLength={2000} defaultValue={editingSchedule?.text} />
              </label>
              <label>
                종류
                <select name="kind" defaultValue={editingSchedule?.kind ?? 'reminder'}>
                  <option value="reminder">예약 알림</option>
                  <option value="followup">동의한 후속 확인</option>
                </select>
              </label>
              <label>
                후속 확인 화제 (후속 확인을 선택한 경우 필수)
                <input name="topic" maxLength={200} defaultValue={editingSchedule?.topic} />
              </label>
              <label>
                날짜와 시간
                <input
                  type="datetime-local"
                  name="time"
                  required
                  defaultValue={
                    editingSchedule
                      ? (() => {
                          const p = localParts(editingSchedule.dueAt, editingSchedule.timezone);
                          return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
                        })()
                      : undefined
                  }
                />
              </label>
              <label>
                시간대
                <input
                  name="timezone"
                  defaultValue={editingSchedule?.timezone ?? timezone}
                  required
                />
              </label>
              <label>
                쉬는 시간 시작
                <input
                  name="quietStart"
                  type="time"
                  defaultValue={editingSchedule?.quietStart ?? '22:00'}
                  required
                />
              </label>
              <label>
                쉬는 시간 끝
                <input
                  name="quietEnd"
                  type="time"
                  defaultValue={editingSchedule?.quietEnd ?? '08:00'}
                  required
                />
              </label>
            </div>
            <label className="check-label">
              <input name="consent" type="checkbox" required />
              선택한 시각과 이 방으로만 한 번 보내는 데 동의해요. 후속 확인은 적은 화제에만
              동의하며, 답하지 않아도 다시 보내지 않아요.
            </label>
            <button className="primary">{editingSchedule ? '수정 확정' : '예약 등록'}</button>
            {editingSchedule && (
              <button type="button" onClick={() => setEditingSchedule(undefined)}>
                수정 닫기
              </button>
            )}
          </form>
        ) : (
          <p>개인 또는 그룹 대화를 선택하면 예약할 수 있어요.</p>
        )}
        {schedules
          .filter((s) => s.roomId === room?.id)
          .map((s) => (
            <div className="card" key={s.id}>
              <strong>{s.text}</strong>
              <p>
                {new Date(s.dueAt).toLocaleString('ko-KR', { timeZone: timezone })} · {s.timezone} ·{' '}
                {s.status}
              </p>
              {s.status === 'queued' && (
                <div className="toolbar">
                  <button onClick={() => setEditingSchedule(s)}>예약 수정</button>
                  <button onClick={() => void change(`/schedules/${s.id}`, 'DELETE')}>
                    예약 취소
                  </button>
                </div>
              )}
            </div>
          ))}
      </section>
      {room && <ReactionSettings key={room.id} room={room} user={user} />}
      <FallbackSettings />
      <Budgets />
      <section className="card">
        <h2>로그인한 기기</h2>
        <p className="muted">임시 대화는 로그아웃할 때 폐기돼요.</p>
        {devices.map((d) => (
          <div className="toolbar card" key={d.id}>
            <span>
              {d.current ? '현재 세션' : '다른 세션'} ·{' '}
              {new Date(d.createdAt).toLocaleString('ko-KR', { timeZone: timezone })}
            </span>
            <button
              onClick={() => {
                void change(`/sessions/${d.id}`, 'DELETE').then((result) => {
                  if (result?.current) onLogout();
                });
              }}
            >
              이 기기 로그아웃
            </button>
          </div>
        ))}
      </section>
      {user.role === 'owner' && (
        <section className="card">
          <h2>사용자 초대</h2>
          <button
            onClick={() => {
              void change('/invites', 'POST', {}).then((r) => {
                if (r) setInvite(String(r.token));
              });
            }}
          >
            하루 동안 유효한 초대 발급
          </button>
          {invite && (
            <div className="code-box">
              <code>{invite}</code>
              <button onClick={() => void navigator.clipboard.writeText(invite)}>복사</button>
            </div>
          )}
        </section>
      )}
    </section>
  );
}
