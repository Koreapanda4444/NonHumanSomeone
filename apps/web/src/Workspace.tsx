import { ConversationDirectory } from './ConversationDirectory.js';
import { Dialog } from './Dialog.js';
import { OperationsPage } from './Operations.js';
import { ConnectionsPage } from './Connections.js';
import { MemoriesPage } from './Memories.js';
import { CharactersPage } from './Characters.js';
import { Chat } from './Chat.js';
import { useEffect, useState, useRef, type FormEvent, type ReactNode } from 'react';
import { Shell } from './layout.js';
import { api, errorText, type User } from './api.js';
export interface Room {
  id: string;
  name: string;
  kind: 'personal' | 'group' | 'temporary';
  ownerId: string;
  characterId: string;
  platform: 'web' | 'discord' | 'instagram';
  revision: number;
  archived?: boolean;
  pinned?: boolean;
  lastActivityAt?: number;
  rating: number;
  guildId?: string;
  threadId?: string;
  externalRoomId?: string;
  accountId?: string;
}
export function mayManageRoom(user: User, room: Room) {
  return room.platform === 'discord' && room.guildId
    ? user.role === 'owner'
    : room.ownerId === user.id;
}
export function RoomSettings({
  room,
  user,
  onChange,
}: {
  room: Room;
  user: User;
  onChange: () => void;
}) {
  const [members, setMembers] = useState<{ id: string; userId: string; role: string }[]>([]),
    [directory, setDirectory] = useState<{ id: string; name: string }[]>([]),
    [error, setError] = useState('');
  const refresh = () => {
    void Promise.all([
      api<typeof members>(`/rooms/${room.id}/members`),
      api<typeof directory>('/directory'),
    ])
      .then(([m, d]) => {
        setMembers(m);
        setDirectory(d);
      })
      .catch((e) => setError(errorText(e)));
  };
  useEffect(refresh, [room.id]);
  const change = (path: string, method: string, body?: unknown) => {
    void api(path, method, body)
      .then(() => {
        refresh();
        onChange();
      })
      .catch((e) => setError(errorText(e)));
  };
  return (
    <section>
      <h3>참여자</h3>
      {members.map((m) => (
        <div className="toolbar" key={m.id}>
          <span>{directory.find((d) => d.id === m.userId)?.name ?? m.userId}</span>
          <span className="badge">{m.role}</span>
          {mayManageRoom(user, room) && m.userId !== room.ownerId && (
            <button onClick={() => change(`/rooms/${room.id}/members/${m.userId}`, 'DELETE')}>
              제외
            </button>
          )}
        </div>
      ))}
      {room.kind === 'group' && mayManageRoom(user, room) && (
        <label>
          참여자 추가
          <select
            aria-label="참여자 추가"
            value=""
            onChange={(e) => {
              if (e.target.value)
                change(`/rooms/${room.id}/members`, 'POST', { userId: e.target.value });
            }}
          >
            <option value="">계정 선택</option>
            {directory
              .filter((d) => !members.some((m) => m.userId === d.id))
              .map((d) => (
                <option value={d.id} key={d.id}>
                  {d.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
export function Workspace({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [view, setView] = useState<
    'chat' | 'characters' | 'memories' | 'connections' | 'operations' | 'directory'
  >('chat');
  const [rooms, setRooms] = useState<Room[]>([]),
    [selected, setSelected] = useState<string>(),
    [query, setQuery] = useState(''),
    [archived, setArchived] = useState(false),
    [kindFilter, setKindFilter] = useState(''),
    [platformFilter, setPlatformFilter] = useState(''),
    [characterFilter, setCharacterFilter] = useState(''),
    [characters, setCharacters] = useState<{ id: string; name: string }[]>([]),
    [creating, setCreating] = useState(false),
    [error, setError] = useState(''),
    [deleting, setDeleting] = useState(false),
    [version, setVersion] = useState(0);
  const navigationEpoch = useRef(0);
  async function openRoom(id: string) {
    const epoch = ++navigationEpoch.current,
      list = await api<Room[]>('/rooms'),
      target = list.find((r) => r.id === id);
    if (epoch !== navigationEpoch.current) return;
    if (!target) throw Error('이 대화에 더 이상 접근할 수 없어요.');
    setRooms(list);
    setQuery('');
    setKindFilter('');
    setPlatformFilter('');
    setCharacterFilter('');
    setArchived(Boolean(target.archived));
    setSelected(id);
    setView('chat');
  }
  const visible = rooms.filter(
    (r) =>
      Boolean(r.archived) === archived &&
      r.name.toLowerCase().includes(query.toLowerCase()) &&
      (!kindFilter || r.kind === kindFilter) &&
      (!platformFilter || r.platform === platformFilter) &&
      (!characterFilter || r.characterId === characterFilter),
  );
  const room = visible.find((r) => r.id === selected);
  useEffect(() => {
    if (!visible.some((r) => r.id === selected)) setSelected(visible[0]?.id);
  }, [rooms, query, archived, kindFilter, platformFilter, characterFilter, selected]);
  useEffect(() => {
    void api<typeof characters>('/characters')
      .then(setCharacters)
      .catch(() => {});
    const timer = setInterval(() => setVersion((v) => v + 1), 5000);
    return () => clearInterval(timer);
  }, []);
  const refresh = () => setVersion((v) => v + 1);
  useEffect(() => {
    const abort = new AbortController();
    api<Room[]>('/rooms', 'GET', undefined, abort.signal)
      .then((list) => {
        setRooms(list);
        setSelected((current) =>
          current && list.some((r) => r.id === current)
            ? current
            : list.find((r) => !r.archived)?.id,
        );
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => abort.abort();
  }, [version]);
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    try {
      const room = await api<Room>('/rooms', 'POST', {
        name: String(data.get('name')),
        kind: String(data.get('kind')),
      });
      setRooms((current) => [...current.filter((item) => item.id !== room.id), room]);
      setCreating(false);
      setView('chat');
      setSelected(room.id);
      refresh();
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function change(method: string, body?: unknown) {
    if (!room) return;
    try {
      await api('/rooms/' + room.id, method, body);
      if (method === 'DELETE') setSelected(undefined);
      setDeleting(false);
      refresh();
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function navigate(value: { pinned?: boolean; archived?: boolean }) {
    if (!room) return;
    try {
      await api('/rooms/' + room.id + '/navigation', 'PATCH', value);
      refresh();
    } catch (e) {
      setError(errorText(e));
    }
  }
  const sidebar = (
    <>
      <button className="primary" onClick={() => setCreating(true)}>
        ＋ 새 대화
      </button>
      <label>
        <span className="sr-only">대화 검색</span>
        <input value={query} placeholder="대화 검색" onChange={(e) => setQuery(e.target.value)} />
      </label>
      <label>
        대화 종류
        <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
          <option value="">모든 종류</option>
          <option value="personal">개인</option>
          <option value="group">그룹</option>
          <option value="temporary">임시</option>
        </select>
      </label>
      <label>
        플랫폼 필터
        <select value={platformFilter} onChange={(e) => setPlatformFilter(e.target.value)}>
          <option value="">모든 플랫폼</option>
          <option value="web">Web</option>
          <option value="discord">Discord</option>
          <option value="instagram">Instagram</option>
        </select>
      </label>
      <label>
        캐릭터 필터
        <select value={characterFilter} onChange={(e) => setCharacterFilter(e.target.value)}>
          <option value="">모든 캐릭터</option>
          {characters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <small className="muted">고정 먼저 · 최근 대화순</small>
      <div className="toolbar">
        <button className="text-button" onClick={() => setArchived(!archived)}>
          {archived ? '진행 중인 대화' : '보관한 대화'}
        </button>
        <span className="muted">{visible.length}</span>
      </div>
      <div className="room-list">
        {visible.map((r) => (
          <button
            key={r.id}
            className={selected === r.id ? 'active' : ''}
            onClick={() => {
              setSelected(r.id);
              setView('chat');
            }}
          >
            {r.pinned ? '📌 ' : ''}
            {r.name}
            <small>
              {r.platform} ·
              {r.kind === 'group'
                ? '그룹'
                : r.kind === 'temporary'
                  ? '임시 · 로그아웃하면 내용 삭제'
                  : '개인'}
            </small>
          </button>
        ))}
      </div>
      <hr className="divider" />
      <nav className="nav">
        <button
          className={view === 'directory' ? 'active' : ''}
          onClick={() => setView('directory')}
        >
          플랫폼별 대화
        </button>
        <button
          className={view === 'characters' ? 'active' : ''}
          onClick={() => setView('characters')}
        >
          캐릭터 보관함
        </button>
        <button className={view === 'memories' ? 'active' : ''} onClick={() => setView('memories')}>
          기억 검토
        </button>
        <button
          className={view === 'connections' ? 'active' : ''}
          onClick={() => setView('connections')}
        >
          계정 · 방 설정
        </button>
        {user.role === 'owner' && (
          <button
            className={view === 'operations' ? 'active' : ''}
            onClick={() => setView('operations')}
          >
            운영 상태
          </button>
        )}
      </nav>
    </>
  );
  const content: ReactNode = room ? (
    <>
      <header className="room-header">
        <div>
          <h2>{room.name}</h2>
          <small className="muted">
            {room.kind === 'temporary'
              ? '저장되지 않는 임시 대화'
              : room.kind === 'group'
                ? '함께 나누는 그룹 대화'
                : '개인 대화'}
          </small>
        </div>
        <div className="toolbar">
          <button
            aria-pressed={room.pinned ?? false}
            onClick={() => void navigate({ pinned: !room.pinned })}
          >
            {room.pinned ? '고정 해제' : '고정'}
          </button>
          <button onClick={() => void navigate({ archived: !room.archived })}>
            {room.archived ? '보관 해제' : '보관'}
          </button>
        </div>
        {mayManageRoom(user, room) && (
          <div className="toolbar">
            <button onClick={() => setDeleting(true)}>삭제</button>
          </div>
        )}
      </header>
      <Chat key={room.id} room={room} user={user} onChange={refresh} />
    </>
  ) : (
    <section className="empty">
      <h1>새 대화를 만들어 보세요</h1>
      <button className="primary" onClick={() => setCreating(true)}>
        새 대화
      </button>
    </section>
  );
  return (
    <>
      <Shell
        user={user}
        title={
          {
            chat: '대화',
            characters: '캐릭터 보관함',
            memories: '기억 검토',
            connections: '계정 · 방 설정',
            operations: '운영 상태',
            directory: '플랫폼별 대화',
          }[view]
        }
        onLogout={onLogout}
        sidebar={sidebar}
        details={
          room ? (
            <>
              <span className="eyebrow">대화 정보</span>
              <h2>{room.name}</h2>
              <RoomSettings room={room} user={user} onChange={refresh} />
            </>
          ) : undefined
        }
      >
        {error && (
          <div role="alert" className="error panel">
            {error}
            <button onClick={() => setError('')}>닫기</button>
          </div>
        )}
        {view === 'directory' ? (
          <ConversationDirectory onOpen={openRoom} />
        ) : view === 'operations' && user.role === 'owner' ? (
          <OperationsPage />
        ) : view === 'connections' ? (
          <ConnectionsPage user={user} room={room} onChange={refresh} onLogout={onLogout} />
        ) : view === 'memories' ? (
          <MemoriesPage key={room?.id ?? 'none'} room={room} user={user} />
        ) : view === 'characters' ? (
          <CharactersPage user={user} room={room} onAssigned={refresh} />
        ) : (
          content
        )}
      </Shell>
      {creating && (
        <Dialog label="새 대화" onClose={() => setCreating(false)}>
          <h2>새 대화</h2>
          <form onSubmit={create}>
            <label>
              대화 이름
              <input autoFocus name="name" required maxLength={100} />
            </label>
            <label>
              대화 방식
              <select name="kind">
                <option value="personal">개인 대화</option>
                <option value="group">그룹 대화</option>
                <option value="temporary">임시 대화</option>
              </select>
            </label>
            <div className="toolbar">
              <button className="primary">만들기</button>
              <button type="button" onClick={() => setCreating(false)}>
                취소
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {deleting && room && (
        <Dialog label="대화 삭제" onClose={() => setDeleting(false)}>
          <h2>대화를 삭제할까요?</h2>
          <p>이 방의 대화·기억·예약이 함께 삭제돼요. 그룹의 다른 참여자에게도 적용돼요.</p>
          <div className="toolbar">
            <button onClick={() => void change('DELETE')}>삭제</button>
            <button data-dialog-initial onClick={() => setDeleting(false)}>
              취소
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
