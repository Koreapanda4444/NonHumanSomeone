import { MessageSearch } from './MessageSearch.js';
import { MediaGallery } from './MediaGallery.js';
import { useTimezone } from './Timezone.js';
import { useVoice } from './Voice.js';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { api, uploadFile, errorText, type User } from './api.js';
import type { Room } from './Workspace.js';
export interface Turn {
  id: string;
  roomId: string;
  senderId: string;
  role: 'user' | 'assistant';
  text: string;
  pieces?: string[];
  status: string;
  sourceEventId: string;
  at: number;
  sequence: number;
  quote?: string;
  replyTo?: string;
  reasonCode?: string;
  regeneratedFrom?: string;
  imported?: boolean;
  timestampPrecision?: 'record';
  actorId?: string;
  modelRoute?: { provider: string; model: string; fallback: boolean; attempts: number };
  imageGeneration?: {
    status:
      'awaiting_confirmation' | 'queued' | 'generating' | 'succeeded' | 'cancelled' | 'failed';
    rootRequestId: string;
    parentTurnId?: string;
  };
  confirmation?: { kind: 'image'; text: string };
  attachments?: { id: string; mime: string; name: string }[];
}
const statusText: Record<string, string> = {
  queued: '대기 중',
  generating: '답변 생성 중',
  checking: '답변 확인 중',
  delivering: '메시지 전송 중',
  sent: '전송 완료',
  cancelled: '취소됨',
  failed: '실패',
  unknown: '전송 여부 미확정',
};
const reasons: Record<string, string> = {
  protected_text_limit: '링크나 코드 한 줄이 플랫폼 메시지 길이를 넘었어요.',
  interrupted_generation: '서비스 재시작으로 중단했어요. 자동으로 다시 보내지 않았어요.',
  scope_changed: '대화 범위나 권한이 변경되어 답변을 취소했어요.',
  billing: '공급자 잔액 또는 결제 설정을 확인해 주세요.',
  authentication: '공급자 인증 설정을 확인해 주세요.',
  daily_limit: '오늘 호출 한도에 도달했어요.',
  rating_input: '이 대화의 표현 범위를 벗어난 요청이에요.',
  rating_output: '표현 범위 안의 답변을 만들지 못했어요.',
};
export function Chat({ room, user, onChange }: { room: Room; user: User; onChange: () => void }) {
  const timezone = useTimezone();
  const [directory, setDirectory] = useState<{ id: string; name: string }[]>([]);
  const [files, setFiles] = useState<{ id: string; mime: string; name: string; size?: number }[]>(
      [],
    ),
    [uploading, setUploading] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]),
    [text, setText] = useState(''),
    [reply, setReply] = useState<Turn>(),
    [error, setError] = useState(''),
    [connection, setConnection] = useState('연결 중'),
    [sending, setSending] = useState(false),
    [hasOlder, setHasOlder] = useState(false),
    [loadingOlder, setLoadingOlder] = useState(false),
    [unread, setUnread] = useState(false),
    [characters, setCharacters] = useState<{ id: string; name: string; active: boolean }[]>([]);
  const voice = useVoice(
    room.id,
    (recognized) => setText((current) => (current ? current + '\n' + recognized : recognized)),
    setError,
  );
  const activeRoom = useRef(room.id),
    bottom = useRef<HTMLDivElement>(null);
  const loadRef = useRef<() => void>(() => {}),
    messages = useRef<HTMLDivElement>(null),
    oldest = useRef<number | undefined>(undefined),
    sticky = useRef(true),
    prependHeight = useRef<number | undefined>(undefined),
    latest = useRef(''),
    pendingJump = useRef<string | undefined>(undefined);
  useEffect(() => {
    activeRoom.current = room.id;
    setTurns([]);
    setFiles([]);
    setReply(undefined);
    setText('');
    setError('');
    setConnection('연결 중');
    oldest.current = undefined;
    sticky.current = true;
    setUnread(false);
    setHasOlder(false);
    const abort = new AbortController(),
      id = room.id;
    const load = () => {
      api<Turn[]>(
        `/rooms/${id}/messages?${oldest.current === undefined ? 'limit=51' : 'from=' + oldest.current}`,
        'GET',
        undefined,
        abort.signal,
      )
        .then((result) => {
          if (activeRoom.current === id) {
            if (oldest.current === undefined) {
              setHasOlder(result.length > 50);
              result = result.slice(-50);
              oldest.current = result[0]?.sequence;
            }
            if (!sticky.current && result.at(-1)?.id !== latest.current) setUnread(true);
            latest.current = result.at(-1)?.id ?? '';
            setTurns(result);
          }
        })
        .catch((e) => {
          if (!abort.signal.aborted && activeRoom.current === id) setError(errorText(e));
        });
    };
    loadRef.current = load;
    load();
    const events = new EventSource(`/api/v1/rooms/${id}/events`);
    events.onopen = () => {
      if (activeRoom.current === id) {
        setConnection('연결됨');
        load();
      }
    };
    events.addEventListener('turn', load);
    events.onerror = () => {
      if (activeRoom.current === id) setConnection('재연결 중 · 전송한 내용은 이력에서 복원돼요');
    };
    return () => {
      abort.abort();
      events.close();
    };
  }, [room.id]);
  useEffect(() => {
    void api<typeof directory>('/directory')
      .then(setDirectory)
      .catch(() => {});
    void api<typeof characters>('/characters')
      .then(setCharacters)
      .catch(() => {});
  }, []);
  useLayoutEffect(() => {
    const box = messages.current;
    if (!box) return;
    if (pendingJump.current) {
      const target = document.getElementById('turn-' + pendingJump.current);
      if (target) {
        target.scrollIntoView({ block: 'center' });
        target.focus({ preventScroll: true });
        pendingJump.current = undefined;
      }
    } else if (prependHeight.current !== undefined) {
      box.scrollTop += box.scrollHeight - prependHeight.current;
      prependHeight.current = undefined;
    } else if (sticky.current) box.scrollTop = box.scrollHeight;
  }, [turns]);
  async function jump(id: string) {
    const destination = room.id;
    try {
      const rows = await api<Turn[]>(
        `/rooms/${destination}/messages?around=${encodeURIComponent(id)}&limit=50`,
      );
      if (activeRoom.current !== destination) return;
      if (!rows.some((t) => t.id === id))
        throw Error('원문이 삭제·만료되었거나 접근 권한이 없어요.');
      sticky.current = false;
      setUnread(false);
      pendingJump.current = id;
      oldest.current = rows[0]?.sequence;
      setHasOlder(true);
      setTurns(rows);
    } catch (e) {
      if (activeRoom.current === destination) setError(errorText(e));
    }
  }
  async function older() {
    if (loadingOlder || oldest.current === undefined) return;
    const destination = room.id;
    setLoadingOlder(true);
    try {
      const rows = await api<Turn[]>(
        `/rooms/${destination}/messages?before=${oldest.current}&limit=51`,
      );
      if (activeRoom.current !== destination) return;
      setHasOlder(rows.length > 50);
      const page = rows.slice(-50);
      prependHeight.current = messages.current?.scrollHeight;
      sticky.current = false;
      oldest.current = page[0]?.sequence ?? oldest.current;
      setTurns((current) =>
        [...page, ...current].filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i),
      );
    } catch (e) {
      if (activeRoom.current === destination) setError(errorText(e));
    } finally {
      setLoadingOlder(false);
    }
  }
  function newest() {
    sticky.current = true;
    setUnread(false);
    const box = messages.current;
    if (box) box.scrollTop = box.scrollHeight;
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if ((!text.trim() && !files.length) || sending || uploading) return;
    const destination = room.id,
      body = text || '첨부파일을 함께 확인해줘.';
    sticky.current = true;
    setUnread(false);
    setSending(true);
    setError('');
    try {
      await api(`/rooms/${destination}/messages`, 'POST', {
        clientRequestId: crypto.randomUUID(),
        text: body,
        attachments: files.map((f) => ({ id: f.id, mime: f.mime })),
        ...(reply ? { replyTo: reply.id } : {}),
      });
      if (activeRoom.current === destination) {
        setText('');
        setFiles([]);
        setReply(undefined);
        loadRef.current();
      }
    } catch (e) {
      if (activeRoom.current === destination) setError(errorText(e));
    } finally {
      setSending(false);
    }
  }
  async function action(turn: Turn, kind: 'cancel' | 'regenerate') {
    const id = room.id;
    try {
      await api(
        `/turns/${encodeURIComponent(turn.id)}/${kind}`,
        'POST',
        kind === 'regenerate' ? { clientRequestId: crypto.randomUUID() } : {},
      );
      if (activeRoom.current === id) loadRef.current();
    } catch (e) {
      if (activeRoom.current === id) setError(errorText(e));
    }
  }
  async function confirmImage(turn: Turn) {
    try {
      await api(`/rooms/${room.id}/messages`, 'POST', {
        clientRequestId: crypto.randomUUID(),
        text: turn.confirmation!.text,
        confirmedImage: true,
      });
      loadRef.current();
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function upload(selected: FileList | null) {
    if (!selected) return;
    if (files.length + selected.length > 5) {
      setError('파일은 한 번에 최대 5개까지 첨부할 수 있어요.');
      return;
    }
    if (
      files.filter((f) => f.mime.startsWith('image/')).length +
        Array.from(selected).filter((f) => f.type.startsWith('image/')).length >
        4 ||
      files.reduce((n, f) => n + (f.size ?? 0), 0) +
        Array.from(selected).reduce((n, f) => n + f.size, 0) >
        20 * 1024 * 1024
    ) {
      setError('이미지 최대 4장, 전체 파일 20 MiB까지 첨부할 수 있어요.');
      return;
    }
    const destination = room.id;
    setUploading(true);
    try {
      for (const file of Array.from(selected)) {
        const result = await uploadFile(destination, file);
        if (activeRoom.current !== destination) return;
        setFiles((current) => [...current, { ...result, size: file.size }]);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setUploading(false);
    }
  }
  const source = (turn: Turn) => turns.find((t) => t.id === turn.sourceEventId + ':user');
  return (
    <section className="chat" aria-label="채팅">
      <MediaGallery key={room.id} room={room} />
      <MessageSearch
        key={'search-' + room.id}
        roomId={room.id}
        timezone={timezone}
        directory={directory}
        onJump={(id) => void jump(id)}
      />
      <div className="chat-meta">
        <span className="connection">
          <i />
          {connection}
        </span>
        {room.ownerId === user.id && (
          <label className="inline-label">
            캐릭터
            <select
              aria-label="현재 캐릭터"
              value={room.characterId}
              onChange={(e) => {
                void api(`/rooms/${room.id}/settings`, 'PATCH', { characterId: e.target.value })
                  .then(() => {
                    onChange();
                    loadRef.current();
                  })
                  .catch((e) => setError(errorText(e)));
              }}
            >
              {characters
                .filter((c) => c.active)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
      <div
        ref={messages}
        className="messages"
        role="log"
        aria-label="대화 이력"
        onScroll={(e) => {
          const box = e.currentTarget;
          sticky.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
          if (sticky.current) setUnread(false);
        }}
      >
        {hasOlder && (
          <button disabled={loadingOlder} onClick={() => void older()}>
            {loadingOlder ? '기록 불러오는 중' : '이전 기록 불러오기'}
          </button>
        )}
        {turns.length === 0 && (
          <div className="empty">
            <div className="avatar">
              <span>
                {characters.find((c) => c.id === room.characterId)?.name.slice(0, 1) ?? 'N'}
              </span>
              <img
                src={'/api/v1/characters/' + room.characterId + '/avatar?revision=' + room.revision}
                alt=""
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            </div>
            <h2>어떤 이야기를 나눠볼까요?</h2>
            <p>일상, 작업 중인 아이디어, 문득 떠오른 질문까지.</p>
          </div>
        )}
        {turns.map((t) => (
          <article
            key={t.id}
            id={'turn-' + t.id}
            className={'message ' + t.role}
            data-role={t.role}
            tabIndex={-1}
          >
            <div className="message-author">
              <span className="speaker-avatar" aria-hidden="true">
                {t.role === 'assistant' ? (
                  <img
                    alt=""
                    src={
                      '/api/v1/characters/' + room.characterId + '/avatar?revision=' + room.revision
                    }
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                ) : (
                  (t.senderId === user.id
                    ? user.name
                    : (directory.find((u) => u.id === (t.actorId ?? t.senderId))?.name ?? '참여자')
                  ).slice(0, 1)
                )}
                {t.role === 'assistant'
                  ? (characters.find((c) => c.id === room.characterId)?.name.slice(0, 1) ?? 'N')
                  : ''}
              </span>
              {t.role === 'assistant'
                ? (characters.find((c) => c.id === room.characterId)?.name ?? '캐릭터')
                : t.senderId === user.id || t.actorId === user.id
                  ? user.name
                  : (directory.find((u) => u.id === t.senderId || u.id === t.actorId)?.name ??
                    '참여자 ' + t.senderId.slice(-6))}
              <time
                dateTime={new Date(t.at).toISOString()}
                title={new Date(t.at).toLocaleString('ko-KR', { timeZone: timezone })}
              >
                {new Date(t.at).toLocaleTimeString('ko-KR', {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: timezone,
                })}
              </time>
            </div>
            {t.replyTo && (
              <div className="reply-preview">
                ↳{' '}
                {turns.find((x) => x.id === t.replyTo)?.text.slice(0, 90) ??
                  t.quote ??
                  '삭제되었거나 볼 수 없는 메시지'}
              </div>
            )}
            {t.regeneratedFrom && <span className="badge">다시 생성한 답변</span>}
            {t.imported && (
              <span className="badge">
                이전 자료 · 시각은 기록 단위 · 전송 {t.status === 'sent' ? '확인' : '미검증'}
              </span>
            )}
            {t.text &&
              (t.pieces?.length ? t.pieces : [t.text]).map((piece, i) => (
                <div className="message-body" key={i}>
                  <MessageBody text={piece} />
                </div>
              ))}
            {t.attachments?.map((file) => (
              <div className="attachment" key={file.id}>
                {file.mime.startsWith('image/') && (
                  <img src={'/api/v1/media/' + file.id} alt={file.name} />
                )}
                <a href={'/api/v1/media/' + file.id} target="_blank" rel="noreferrer">
                  {file.name}
                </a>
              </div>
            ))}
            {t.modelRoute?.fallback && (
              <p className="muted">
                동의한 대체 공급자 {t.modelRoute.provider} · {t.modelRoute.model} 사용
              </p>
            )}
            {t.imageGeneration && (
              <p role="status">
                이미지:{' '}
                {
                  {
                    awaiting_confirmation: '확인 대기',
                    queued: '대기',
                    generating: '생성 중',
                    succeeded: '생성 완료',
                    cancelled: '취소됨',
                    failed: '생성 실패',
                  }[t.imageGeneration.status]
                }
                {t.imageGeneration.parentTurnId ? ' · 이전 이미지 요청에 연결됨' : ''}
              </p>
            )}
            {t.confirmation && (
              <button onClick={() => void confirmImage(t)}>확인 · 이미지 생성</button>
            )}
            {t.role === 'assistant' && t.status !== 'sent' && (
              <p className={t.status === 'failed' ? 'error' : 'muted'} role="status">
                {statusText[t.status] ?? t.status}
                {t.reasonCode && reasons[t.reasonCode] ? ' · ' + reasons[t.reasonCode] : ''}
                {t.status === 'unknown'
                  ? ' · 다시 보내면 중복될 수 있어요. 운영 화면에서 확인해 주세요.'
                  : ''}
              </p>
            )}
            <div className="message-actions">
              {t.status === 'sent' && <button onClick={() => setReply(t)}>답장</button>}
              {t.role === 'assistant' && t.status === 'sent' && voice.capabilities.output && (
                <button
                  onClick={() => {
                    if (voice.playing === t.id) voice.stopPlayback();
                    else void voice.play(t.id);
                  }}
                >
                  {voice.playing === t.id ? '재생 중지' : 'AI 음성으로 듣기'}
                </button>
              )}
              {t.role === 'assistant' && source(t)?.senderId === user.id && (
                <>
                  {['queued', 'generating', 'checking'].includes(t.status) && (
                    <button onClick={() => void action(t, 'cancel')}>취소</button>
                  )}
                  {['sent', 'failed', 'cancelled'].includes(t.status) && (
                    <button onClick={() => void action(t, 'regenerate')}>
                      {t.status === 'sent' ? '다시 생성' : '다시 보내기'}
                    </button>
                  )}
                </>
              )}
            </div>
          </article>
        ))}
        <div ref={bottom} />
      </div>
      {unread && (
        <button className="new-messages" onClick={newest}>
          새 메시지로 이동 ↓
        </button>
      )}
      <form className="composer" onSubmit={(e) => void send(e)}>
        {reply && (
          <div className="reply-preview">
            답장: {reply.text.slice(0, 90)}
            <button type="button" onClick={() => setReply(undefined)}>
              ×
            </button>
          </div>
        )}
        <div className="toolbar">
          {voice.capabilities.input && voice.state === 'idle' && (
            <button className="voice-button" type="button" onClick={() => void voice.start()}>
              마이크로 입력
            </button>
          )}
          {voice.state !== 'idle' && (
            <>
              <span className="recording-indicator" role="status">
                {voice.state === 'recording'
                  ? '● 녹음 중 · 최대 60초'
                  : voice.state === 'permission'
                    ? '마이크 허용 대기'
                    : '음성을 글로 바꾸는 중'}
              </span>
              {voice.state === 'recording' && (
                <button type="button" onClick={voice.stop}>
                  녹음 중지
                </button>
              )}
              <button type="button" onClick={voice.cancel}>
                음성 취소
              </button>
            </>
          )}
          <label className="file-button">
            {uploading ? '업로드 중…' : '＋ 파일 첨부'}
            <input
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,text/plain,application/pdf"
              disabled={uploading}
              onChange={(e) => {
                void upload(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
          {files.map((file, index) => (
            <span className="tag" key={file.id}>
              {index + 1}. {file.name}
              <button
                type="button"
                aria-label={`${file.name} 앞으로`}
                disabled={index === 0}
                onClick={() =>
                  setFiles((current) => {
                    const next = [...current];
                    [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
                    return next;
                  })
                }
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={`${file.name} 뒤로`}
                disabled={index === files.length - 1}
                onClick={() =>
                  setFiles((current) => {
                    const next = [...current];
                    [next[index], next[index + 1]] = [next[index + 1]!, next[index]!];
                    return next;
                  })
                }
              >
                ↓
              </button>
              <button type="button" onClick={() => setFiles(files.filter((f) => f.id !== file.id))}>
                ×
              </button>
            </span>
          ))}
        </div>
        <div className="composer-row">
          <textarea
            aria-label="메시지"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            maxLength={20000}
            placeholder="희수에게 메시지 보내기"
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.nativeEvent.keyCode !== 229
              ) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button
            className="primary"
            disabled={sending || uploading || (!text.trim() && !files.length)}
          >
            {sending ? '전송 중' : '보내기'}
          </button>
        </div>
        <small className="muted">
          {room.kind === 'temporary'
            ? '임시 대화 · 기억 저장과 예약을 사용하지 않아요.'
            : '기억은 직접 저장하거나 후보를 승인한 뒤에 사용돼요.'}{' '}
          · Shift+Enter 줄바꿈
        </small>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}

function MessageBody({ text }: { text: string }) {
  return (
    <>
      {text.split(/(```[\s\S]*?```)/g).map((part, i) =>
        part.startsWith('```') ? (
          <pre key={i} tabIndex={0}>
            <code>{part.replace(/^```[^\n]*\n?/, '').replace(/```$/, '')}</code>
          </pre>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}
