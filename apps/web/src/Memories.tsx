import { EmotionPanel } from './EmotionPanel.js';
import { MemoryPeriod } from './MemoryPeriod.js';
import { localCandidates } from '../../../packages/core/src/relative-time.js';
import { Dialog } from './Dialog.js';
import { useTimezone } from './Timezone.js';
import { useEffect, useRef, useState, type FormEvent } from 'react';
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
  replacedBy?: string;
  memoryType?: string;
  validFrom?: number;
  validUntil?: number;
  importance?: number;
  mergedFrom?: { id: string; status: string }[];
  evidence?: { sourceConfidence: number; importance: number; sourceCount: number };
}
interface Summary extends Memory {
  approvals: string[];
  participants: string[];
}
interface Identity {
  id: string;
  platform: string;
  externalId: string;
  accountId: string;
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
    [deleting, setDeleting] = useState<Memory>(),
    [page, setPage] = useState(1),
    [total, setTotal] = useState(0),
    [query, setQuery] = useState(''),
    [status, setStatus] = useState('all'),
    [type, setType] = useState(''),
    [selected, setSelected] = useState<string[]>([]),
    [merging, setMerging] = useState(false),
    [primary, setPrimary] = useState(''),
    [bulkDeleting, setBulkDeleting] = useState(false),
    [validFrom, setValidFrom] = useState(''),
    [busy, setBusy] = useState(false);
  const activeRoom = useRef(room?.id),
    loadEpoch = useRef(0),
    loadAbort = useRef<AbortController | undefined>(undefined);
  activeRoom.current = room?.id;
  const load = () => {
    if (!room) return Promise.resolve();
    loadAbort.current?.abort();
    const abort = new AbortController();
    loadAbort.current = abort;
    const id = room.id,
      epoch = ++loadEpoch.current,
      params = new URLSearchParams({ page: String(page), pageSize: '20', q: query, status });
    if (type) params.set('type', type);
    return Promise.all([
      api<{ items: Memory[]; total: number }>(
        `/rooms/${id}/memories/review?${params}`,
        'GET',
        undefined,
        abort.signal,
      ),
      api<Summary[]>('/summaries?roomId=' + encodeURIComponent(id), 'GET', undefined, abort.signal),
      api<Turn[]>(`/rooms/${id}/messages`, 'GET', undefined, abort.signal),
      api<{ identities: Identity[] }>('/links', 'GET', undefined, abort.signal),
    ])
      .then(([m, s, t, l]) => {
        if (activeRoom.current !== id || epoch !== loadEpoch.current || abort.signal.aborted)
          return;
        setMemories(m.items);
        setTotal(m.total);
        setSummaries(s);
        setTurns(t);
        setIdentities(l.identities);
        setSelected((current) =>
          current.filter((id) => m.items.some((x) => x.id === id && x.ownerId === user.id)),
        );
        if (page > 1 && m.items.length === 0) setPage(Math.max(1, Math.ceil(m.total / 20)));
      })
      .catch((e) => {
        if (!abort.signal.aborted && activeRoom.current === id) setError(errorText(e));
      });
  };
  useEffect(() => {
    setSharing(undefined);
    setEdit(undefined);
    setSelected([]);
    void load();
    return () => {
      loadAbort.current?.abort();
    };
  }, [room?.id, page, query, status, type]);
  async function batch(action: 'approve' | 'pin' | 'unpin' | 'delete') {
    if (!room) return;
    const count = selected.length;
    const result = await change(`/rooms/${room.id}/memories/review`, 'POST', {
      ids: selected,
      action,
    });
    if (result) {
      setSelected([]);
      setNotice(`선택한 기억 ${count}건에 ${action} 작업을 저장했어요.`);
      setBulkDeleting(false);
    }
  }
  async function correct(id: string) {
    if (!room) return;
    let patch: unknown = { roomId: room.id, text };
    if (validFrom) {
      const times = localCandidates(validFrom, timezone);
      if (times.length !== 1 || times[0]! <= Date.now()) {
        setError('정정 시작 시각은 선택한 시간대의 유효한 미래 시각이어야 해요.');
        return;
      }
      patch = { roomId: room.id, operation: 'replace', text, validFrom: times[0] };
    }
    const result = await change(`/memories/${id}`, 'PATCH', patch);
    if (result) setEdit(undefined);
  }
  async function change(path: string, method: string, body?: unknown) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api(path, method, body);
      await load();
      setNotice('기억 설정을 반영했어요. 다음 대화부터 적용돼요.');
      return result;
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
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
      memoryType: String(data.get('memoryType')),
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
      <section className="empty">
        <h1>기억을 살펴볼 대화를 선택하세요</h1>
      </section>
    );
  return (
    <section className="panel feature-page">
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
      <EmotionPanel key={room.id + room.characterId + room.revision} room={room} user={user} />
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
              기억 유형
              <select name="memoryType">
                <option value="fact">사실</option>
                <option value="preference">취향</option>
                <option value="event">사건</option>
                <option value="schedule">일정 정보 (예약 아님)</option>
                <option value="conversation">대화 정보</option>
                <option value="correction">정정</option>
                <option value="joint">내가 기록한 공동 사건 (전체 합의 아님)</option>
              </select>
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
      <div className="memory-filters">
        <label>
          기억 검색
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label>
          기억 상태
          <select
            aria-label="기억 상태"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            {[
              ['all', '모든 상태'],
              ['candidate', '후보'],
              ['approved', '승인'],
              ['recheck', '재확인 필요'],
              ['cancelled', '취소'],
            ].map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          유형 필터
          <select
            aria-label="기억 유형 필터"
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setPage(1);
            }}
          >
            <option value="">모든 유형</option>
            {['fact', 'preference', 'event', 'schedule', 'conversation', 'joint', 'correction'].map(
              (t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ),
            )}
          </select>
        </label>
      </div>
      <p role="status">
        기억 {total}건 · {page}쪽
      </p>
      <div className="toolbar">
        <button disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
          이전 기억
        </button>
        <button disabled={page * 20 >= total} onClick={() => setPage((p) => p + 1)}>
          다음 기억
        </button>
      </div>
      {selected.length > 0 && (
        <section className="card">
          <p>현재 목록에서 내 기억 {selected.length}건 선택</p>
          <div className="toolbar">
            <button
              disabled={
                !selected.every((id) => memories.find((m) => m.id === id)?.status === 'candidate')
              }
              onClick={() => void batch('approve')}
            >
              선택 후보 승인
            </button>
            <button onClick={() => void batch('pin')}>선택 고정</button>
            <button onClick={() => void batch('unpin')}>선택 고정 해제</button>
            <button
              disabled={
                selected.length < 2 ||
                selected.length > 10 ||
                !selected.every((id) =>
                  ['candidate', 'approved'].includes(
                    memories.find((m) => m.id === id)?.status ?? '',
                  ),
                )
              }
              onClick={() => {
                setPrimary(selected[0]!);
                setMerging(true);
              }}
            >
              선택 기억 병합
            </button>
            <button onClick={() => setBulkDeleting(true)}>선택 기억 삭제</button>
          </div>
        </section>
      )}
      {memories.length === 0 && <p className="muted">아직 저장한 기억이 없어요.</p>}
      {memories.map((m) => (
        <article className="card memory-card" key={m.id}>
          <div className="toolbar">
            {m.ownerId === user.id && (
              <label className="check-label">
                <input
                  type="checkbox"
                  aria-label={m.text + ' 선택'}
                  checked={selected.includes(m.id)}
                  onChange={(e) =>
                    setSelected((current) =>
                      e.target.checked ? [...current, m.id] : current.filter((id) => id !== m.id),
                    )
                  }
                />
                선택
              </label>
            )}
            <span className="badge">
              {{
                candidate: '검토할 후보',
                approved: '승인된 기억',
                recheck: '재확인 필요',
                cancelled: '취소된 기억',
              }[m.status] ?? m.status}
            </span>
            {m.pinned && <span className="tag">고정됨</span>}
            <span className="muted">
              {new Date(m.createdAt).toLocaleDateString('ko-KR', { timeZone: timezone })}
            </span>
          </div>
          {edit === m.id ? (
            <div>
              <label>
                정정할 내용
                <textarea
                  aria-label="정정할 내용"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
              <label>
                정정 시작 시각 (비우면 지금) · {timezone}
                <input
                  aria-label="정정 시작 시각"
                  type="datetime-local"
                  value={validFrom}
                  onChange={(e) => setValidFrom(e.target.value)}
                />
              </label>
            </div>
          ) : (
            <p className="memory-text">{m.text}</p>
          )}
          <small>
            유형 {m.memoryType ?? 'fact'} · 중요도 {m.evidence?.importance ?? m.importance ?? 50} ·
            출처 신뢰도 {m.evidence?.sourceConfidence ?? '미제공'} · 출처 {m.sourceIds.length}건
            {m.validFrom
              ? ' · 유효 시작 ' +
                new Date(m.validFrom).toLocaleString('ko-KR', { timeZone: timezone })
              : ''}
            {m.validUntil
              ? ' · 유효 종료 ' +
                new Date(m.validUntil).toLocaleString('ko-KR', { timeZone: timezone })
              : ''}
          </small>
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
                    <button className="primary" onClick={() => void correct(m.id)}>
                      정정 저장
                    </button>
                    <button onClick={() => setEdit(undefined)}>취소</button>
                  </>
                ) : (
                  <button
                    disabled={m.status !== 'approved'}
                    onClick={() => {
                      setEdit(m.id);
                      setValidFrom('');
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
                {m.status === 'approved' && (
                  <>
                    <button
                      onClick={() =>
                        void change(`/memories/${m.id}`, 'PATCH', {
                          roomId: room.id,
                          operation: 'recheck',
                        })
                      }
                    >
                      재확인 필요로 표시
                    </button>
                    <button
                      onClick={() =>
                        void change(`/memories/${m.id}`, 'PATCH', {
                          roomId: room.id,
                          operation: 'cancel',
                        })
                      }
                    >
                      더 이상 유효하지 않음
                    </button>
                  </>
                )}
                {m.mergedFrom && !m.replacedBy && (
                  <button
                    onClick={() =>
                      void change(`/memories/${m.id}/unmerge`, 'POST', { roomId: room.id })
                    }
                  >
                    병합 되돌리기
                  </button>
                )}
                <button onClick={() => setDeleting(m)}>삭제</button>
              </>
            )}
          </div>
          {m.ownerId === user.id && (
            <MemoryPeriod
              key={m.id + ':' + m.expiresAt + ':' + m.pinned + ':' + m.importance}
              memory={m}
              timezone={timezone}
              onSave={(value) =>
                change(`/memories/${m.id}`, 'PATCH', { roomId: room.id, ...value })
              }
            />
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
                  선택한 기억 → {i.platform} 개인 DM · 사용자 {i.externalId} · 수신 계정{' '}
                  {i.accountId}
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
      {merging && (
        <Dialog label="기억 병합" onClose={() => setMerging(false)}>
          <h2>기억 병합</h2>
          <p>
            선택한 기억의 출처를 모두 보존하고 아래에서 고른 내용을 대표로 사용해요. 후보가 포함되면
            병합 결과도 후보입니다.
          </p>
          {selected.map((id) => {
            const m = memories.find((m) => m.id === id);
            return (
              <label key={id}>
                <input
                  type="radio"
                  name="primary-memory"
                  checked={primary === id}
                  onChange={() => setPrimary(id)}
                />
                {m?.text}
              </label>
            );
          })}
          <button
            onClick={() => {
              void change('/memories/merge', 'POST', {
                roomId: room.id,
                ids: selected,
                primaryId: primary,
              }).then((result) => {
                if (result) {
                  setMerging(false);
                  setSelected([]);
                }
              });
            }}
          >
            병합 저장
          </button>
          <button onClick={() => setMerging(false)}>취소</button>
        </Dialog>
      )}
      {bulkDeleting && (
        <Dialog label="선택 기억 삭제" onClose={() => setBulkDeleting(false)}>
          <h2>선택 기억 {selected.length}건 삭제</h2>
          <p>관련 원문·파생 답변·요약도 무효화합니다.</p>
          <button onClick={() => void batch('delete')}>선택 삭제 확인</button>
          <button onClick={() => setBulkDeleting(false)}>취소</button>
        </Dialog>
      )}
      {sources && (
        <Dialog label={sourceTitle} onClose={() => setSources(undefined)}>
          <h2>{sourceTitle}</h2>
          {sources.map((s, i) => (
            <div className="card" key={i}>
              <span className="muted">
                {s.kind}
                {s.at ? ' · ' + new Date(s.at).toLocaleString('ko-KR', { timeZone: timezone }) : ''}
              </span>
              <p className="memory-text">{s.text}</p>
            </div>
          ))}
          <button onClick={() => setSources(undefined)}>닫기</button>
        </Dialog>
      )}
      {deleting && (
        <Dialog label="기억 삭제" onClose={() => setDeleting(undefined)}>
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
            <button data-dialog-initial onClick={() => setDeleting(undefined)}>
              취소
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
