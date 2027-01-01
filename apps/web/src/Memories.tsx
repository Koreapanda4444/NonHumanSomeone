import { useTimezone } from './Timezone.js';
import { useEffect, useState, type FormEvent } from 'react';
import { api, errorText, type User } from './api.js';
import type { Room } from './Workspace.js';
import type { Turn } from './Chat.js';
interface Memory {
  id: string;
  ownerId: string;
  text: string;
  status: string;
  sourceIds: string[];
  pinned: boolean;
  expiresAt: number;
  createdAt: number;
  keywords: string[];
  kind: string;
}
interface Summary extends Memory {
  approvals: string[];
  participants: string[];
}
interface Identity {
  id: string;
  platform: string;
  externalId: string;
  active: boolean;
}
interface Grant {
  id: string;
  identityId: string;
  active: boolean;
}
export function MemoriesPage({ room, user }: { room?: Room; user: User }) {
  const timezone = useTimezone();
  const [memories, setMemories] = useState<Memory[]>([]),
    [summaries, setSummaries] = useState<Summary[]>([]),
    [turns, setTurns] = useState<Turn[]>([]),
    [identities, setIdentities] = useState<Identity[]>([]),
    [grants, setGrants] = useState<Grant[]>([]),
    [sharing, setSharing] = useState<string>(),
    [edit, setEdit] = useState<string>(),
    [text, setText] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [sources, setSources] = useState<{ text: string; at?: number; kind: string }[]>(),
    [sourceTitle, setSourceTitle] = useState(''),
    [deleting, setDeleting] = useState<Memory>();
  const load = () => {
    if (!room) return;
    void Promise.all([
      api<Memory[]>('/memories?roomId=' + encodeURIComponent(room.id)),
      api<Summary[]>('/summaries?roomId=' + encodeURIComponent(room.id)),
      api<Turn[]>(`/rooms/${room.id}/messages`),
      api<{ identities: Identity[] }>('/links'),
    ])
      .then(([m, s, t, l]) => {
        setMemories(m);
        setSummaries(s);
        setTurns(t);
        setIdentities(l.identities);
      })
      .catch((e) => setError(errorText(e)));
  };
  useEffect(() => {
    setSharing(undefined);
    setEdit(undefined);
    load();
  }, [room?.id]);
  async function change(path: string, method: string, body?: unknown) {
    try {
      const result = await api(path, method, body);
      load();
      setNotice('기억 설정을 반영했어요. 다음 대화부터 적용돼요.');
      return result;
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!room) return;
    const data = new FormData(e.currentTarget),
      form = e.currentTarget;
    const result = await change('/memories', 'POST', {
      roomId: room.id,
      text: String(data.get('text')),
      sourceIds: [String(data.get('source'))],
      explicit: data.get('approved') === 'on',
      keywords: String(data.get('keywords'))
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    });
    if (result) form.reset();
  }
  async function share(memoryId: string) {
    try {
      setGrants(await api<Grant[]>(`/memories/${encodeURIComponent(memoryId)}/grants`));
      setSharing(memoryId);
    } catch (e) {
      setError(errorText(e));
    }
  }
  if (!room)
    return (
      <main className="empty">
        <h1>기억을 살펴볼 대화를 선택하세요</h1>
      </main>
    );
  return (
    <main className="panel feature-page">
      <span className="eyebrow">MEMORY</span>
      <h1>기억 검토</h1>
      <p>
        <strong>{room.name}</strong>에서 쓰는 기억이에요. 후보는 승인하기 전까지 대화에 사용하지
        않아요.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {room.kind === 'temporary' ? (
        <p>임시 대화에서는 장기 기억과 요약을 만들지 않아요.</p>
      ) : (
        <details className="card">
          <summary>대화에서 기억 저장하기</summary>
          <form onSubmit={(e) => void save(e)}>
            <label>
              출처 메시지
              <select name="source" required>
                <option value="">메시지 선택</option>
                {turns
                  .filter(
                    (t) =>
                      t.role === 'user' &&
                      (t.senderId === user.id || t.actorId === user.id) &&
                      t.status === 'sent',
                  )
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.text.slice(0, 100)}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              기억할 내용
              <textarea name="text" required maxLength={4000} rows={3} />
            </label>
            <label>
              검색 키워드 · 쉼표로 구분
              <input name="keywords" />
            </label>
            <label className="check-label">
              <input type="checkbox" name="approved" defaultChecked />
              내가 확인한 사실로 저장
            </label>
            <button className="primary">저장</button>
          </form>
        </details>
      )}
      {memories.length === 0 && <p className="muted">아직 저장한 기억이 없어요.</p>}
      {memories.map((m) => (
        <article className="card memory-card" key={m.id}>
          <div className="toolbar">
            <span className="badge">
              {m.status === 'candidate' ? '검토할 후보' : '승인된 기억'}
            </span>
            {m.pinned && <span className="tag">고정됨</span>}
            <span className="muted">
              {new Date(m.createdAt).toLocaleDateString('ko-KR', { timeZone: timezone })}
            </span>
          </div>
          {edit === m.id ? (
            <label>
              정정할 내용
              <textarea value={text} onChange={(e) => setText(e.target.value)} />
            </label>
          ) : (
            <p className="memory-text">{m.text}</p>
          )}
          <div className="toolbar">
            {m.keywords.map((k) => (
              <span className="tag" key={k}>
                {k}
              </span>
            ))}
          </div>
          <p className="muted">
            {m.pinned
              ? '직접 해제할 때까지 고정'
              : new Date(m.expiresAt).toLocaleString('ko-KR', { timeZone: timezone }) +
                ' 만료'}{' '}
            · 출처 {m.sourceIds.length}건
          </p>
          <div className="toolbar">
            <button
              onClick={() => {
                setSourceTitle('기억의 출처');
                void api<typeof sources>(
                  `/memories/${m.id}/sources?roomId=${encodeURIComponent(room.id)}`,
                )
                  .then(setSources)
                  .catch((e) => setError(errorText(e)));
              }}
            >
              출처 보기
            </button>
            {m.ownerId === user.id && (
              <>
                {m.status === 'candidate' && (
                  <button
                    onClick={() =>
                      void change(`/memories/${m.id}`, 'PATCH', { roomId: room.id, approve: true })
                    }
                  >
                    승인
                  </button>
                )}
                {edit === m.id ? (
                  <>
                    <button
                      className="primary"
                      onClick={() => {
                        void change(`/memories/${m.id}`, 'PATCH', { roomId: room.id, text }).then(
                          () => setEdit(undefined),
                        );
                      }}
                    >
                      정정 저장
                    </button>
                    <button onClick={() => setEdit(undefined)}>취소</button>
                  </>
                ) : (
                  <button
                    onClick={() => {
                      setEdit(m.id);
                      setText(m.text);
                    }}
                  >
                    정정
                  </button>
                )}
                <button
                  onClick={() =>
                    void change(`/memories/${m.id}`, 'PATCH', {
                      roomId: room.id,
                      pinned: !m.pinned,
                    })
                  }
                >
                  {m.pinned ? '고정 해제' : '고정'}
                </button>
                {m.status === 'approved' && (
                  <button onClick={() => void share(m.id)}>공유 대상</button>
                )}
                <button onClick={() => setDeleting(m)}>삭제</button>
              </>
            )}
          </div>
          {m.ownerId === user.id && !m.pinned && (
            <label>
              만료일
              <input
                type="datetime-local"
                aria-label="기억 만료일"
                value={new Date(m.expiresAt - new Date(m.expiresAt).getTimezoneOffset() * 60000)
                  .toISOString()
                  .slice(0, 16)}
                onChange={(e) => {
                  const at = new Date(e.target.value).getTime();
                  if (Number.isFinite(at))
                    void change(`/memories/${m.id}`, 'PATCH', { roomId: room.id, expiresAt: at });
                }}
              />
            </label>
          )}
          {sharing === m.id && (
            <section className="sharing">
              <h3>이 기억만 공유할 곳</h3>
              <p className="muted">
                계정 연결과 별도로, 선택한 개인 대화에만 허용돼요. 공동 채널에는 공유되지 않아요.
              </p>
              {identities.map((i) => (
                <label className="check-label" key={i.id}>
                  <input
                    type="checkbox"
                    checked={grants.some((g) => g.identityId === i.id && g.active)}
                    onChange={(e) => {
                      void change(`/memories/${m.id}/grants`, 'POST', {
                        identityId: i.id,
                        active: e.target.checked,
                      }).then(() => share(m.id));
                    }}
                  />
                  {i.platform} · {i.platform === 'web' ? '현재 웹 계정' : i.externalId}
                </label>
              ))}
              <button onClick={() => setSharing(undefined)}>닫기</button>
            </section>
          )}
        </article>
      ))}
      <h2>요약과 공동 에피소드</h2>
      <p className="muted">공동 에피소드는 참여자 모두가 확인한 뒤에만 확정돼요.</p>
      {summaries.map((s) => (
        <article className="card" key={s.id}>
          <span className="badge">{s.status === 'approved' ? '확정' : '합의 전 후보'}</span>
          <p className="memory-text">{s.text}</p>
          <p className="muted">
            확인 {s.approvals.length}/{s.participants.length}
          </p>
          {s.status === 'candidate' &&
            s.participants.includes(user.id) &&
            !s.approvals.includes(user.id) && (
              <button onClick={() => void change(`/summaries/${s.id}/approve`, 'POST', {})}>
                내용 확인 · 승인
              </button>
            )}
        </article>
      ))}
      {sources && (
        <div className="modal-backdrop">
          <section className="modal" role="dialog" aria-modal="true" aria-label={sourceTitle}>
            <h2>{sourceTitle}</h2>
            {sources.map((s, i) => (
              <div className="card" key={i}>
                <span className="muted">
                  {s.kind}
                  {s.at
                    ? ' · ' + new Date(s.at).toLocaleString('ko-KR', { timeZone: timezone })
                    : ''}
                </span>
                <p className="memory-text">{s.text}</p>
              </div>
            ))}
            <button onClick={() => setSources(undefined)}>닫기</button>
          </section>
        </div>
      )}
      {deleting && (
        <div className="modal-backdrop">
          <section className="modal" role="dialog" aria-modal="true" aria-label="기억 삭제">
            <h2>이 기억을 삭제할까요?</h2>
            <p>관련 원문과 요약의 재사용도 막아요. 전체 대화방 삭제와는 별개예요.</p>
            <div className="toolbar">
              <button
                onClick={() => {
                  void change(
                    `/memories/${deleting.id}?roomId=${encodeURIComponent(room.id)}`,
                    'DELETE',
                  ).then(() => setDeleting(undefined));
                }}
              >
                삭제
              </button>
              <button onClick={() => setDeleting(undefined)}>취소</button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
