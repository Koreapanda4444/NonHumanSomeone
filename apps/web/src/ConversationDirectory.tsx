import { useEffect, useState } from 'react';
import { api, errorText } from './api.js';
interface Entry {
  id: string;
  name: string;
  kind: string;
  platform: string;
  revision: number;
  accountId: string | null;
  externalUserId: string | null;
  guildId: string | null;
  threadId: string | null;
  archived: boolean;
  memory: { local: number; shared: number; temporary: boolean };
  webInputDestination: string;
}
interface Directory {
  groups: { characterId: string; name: string; rooms: Entry[] }[];
  automaticTranscriptMerge: boolean;
  identityMatching: string;
  asOf: number;
}
export function ConversationDirectory({ onOpen }: { onOpen: (id: string) => Promise<void> }) {
  const [data, setData] = useState<Directory>(),
    [character, setCharacter] = useState(''),
    [platform, setPlatform] = useState(''),
    [kind, setKind] = useState(''),
    [query, setQuery] = useState(''),
    [archived, setArchived] = useState(false),
    [version, setVersion] = useState(0),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void api<Directory>('/conversations/directory', 'GET', undefined, controller.signal)
      .then(setData)
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e));
      });
    return () => controller.abort();
  }, [version]);
  const visible =
    data?.groups
      .filter((g) => !character || g.characterId === character)
      .map((g) => ({
        ...g,
        rooms: g.rooms.filter(
          (r) =>
            (archived || !r.archived) &&
            (!platform || r.platform === platform) &&
            (!kind || r.kind === kind) &&
            r.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
        ),
      }))
      .filter((g) => g.rooms.length) ?? [];
  return (
    <section className="feature-page conversation-directory">
      <span className="eyebrow">CONVERSATIONS</span>
      <h1>플랫폼별 대화</h1>
      <p>
        같은 캐릭터의 대화를 모아 찾아요. 각 개인 DM·그룹·스레드의 원문과 문맥은 별도예요. 같은
        표시명으로 계정을 연결하거나 원문을 합치지 않아요.
      </p>
      <div className="form-grid">
        <label>
          대화 이름 검색
          <input value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <label>
          찾을 캐릭터
          <select value={character} onChange={(e) => setCharacter(e.target.value)}>
            <option value="">모든 캐릭터</option>
            {data?.groups.map((g) => (
              <option key={g.characterId} value={g.characterId}>
                {g.name} · {g.characterId}
              </option>
            ))}
          </select>
        </label>
        <label>
          찾을 플랫폼
          <select value={platform} onChange={(e) => setPlatform(e.target.value)}>
            <option value="">모든 플랫폼</option>
            {['web', 'discord', 'instagram'].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          찾을 대화 종류
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">모든 종류</option>
            <option value="personal">개인 DM</option>
            <option value="group">그룹·스레드</option>
            <option value="temporary">임시</option>
          </select>
        </label>
      </div>
      <label className="check-label">
        <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
        보관한 대화 포함
      </label>
      <button disabled={busy} onClick={() => setVersion((v) => v + 1)}>
        플랫폼 대화 새로고침
      </button>
      {!data && <p role="status">접근 가능한 대화를 확인하고 있어요.</p>}
      {data && !visible.length && <p>조건에 맞는 대화가 없어요.</p>}
      {visible.map((g) => (
        <section className="card" key={g.characterId}>
          <h2>
            {g.name} · {g.characterId}
          </h2>
          <div className="character-grid">
            {g.rooms.map((r) => (
              <article className="card platform-conversation" key={r.id}>
                <h3>{r.name}</h3>
                <p>
                  {r.platform} · {r.kind} · 버전 {r.revision}
                  {r.archived ? ' · 보관됨' : ''}
                </p>
                <p>
                  수신 계정 {r.accountId ?? '없음'}
                  {r.externalUserId ? ' · 외부 사용자 ' + r.externalUserId : ''}
                  {r.guildId ? ' · 서버 ' + r.guildId : ''}
                  {r.threadId ? ' · 스레드 ' + r.threadId : ''}
                </p>
                <p>
                  {r.memory.temporary
                    ? '임시 대화 · 영구 공유 없음'
                    : `이 방에서 읽을 수 있는 기억: 방 안 ${r.memory.local}건 · 명시적 공유 ${r.memory.shared}건`}
                </p>
                <small>
                  {r.webInputDestination === 'web-room'
                    ? '입력은 이 Web 방에 저장돼요.'
                    : 'Web 관리 입력은 이 방의 로컬 이력에만 저장되고 외부 플랫폼에는 발송되지 않아요.'}
                </small>
                <button
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    void onOpen(r.id)
                      .catch((e) => setError(errorText(e)))
                      .finally(() => setBusy(false));
                  }}
                >
                  이 대화 열기
                </button>
              </article>
            ))}
          </div>
        </section>
      ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
