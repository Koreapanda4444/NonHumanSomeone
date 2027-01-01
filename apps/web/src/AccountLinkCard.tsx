import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog.js';
import { api, errorText } from './api.js';
export interface AccountLink {
  id: string;
  platform: string;
  status: string;
  expiresAt: number;
  externalId?: string;
  accountId?: string;
}
interface Sharing {
  target: { identityId: string | null };
  direction: string;
  automaticReverseSharing: boolean;
  rawConversationMerge: boolean;
  rooms: { id: string; name: string; platform: string; characterId: string }[];
  selected: {
    memoryId: string;
    text: string | null;
    sourceRoom: { name: string; characterId: string } | null;
    state: string;
  }[];
  impact: { activeGrants: number; pendingSharedAnswers: number; externalMessagesRecalled: boolean };
  choices: {
    page: number;
    total: number;
    pageSize: number;
    items: { id: string; text: string; characterId: string; active: boolean }[];
  };
}
export function AccountLinkCard({ link, onChange }: { link: AccountLink; onChange: () => void }) {
  const [dialog, setDialog] = useState<'confirm' | 'unlink'>(),
    [ack, setAck] = useState(false),
    [sharing, setSharing] = useState<Sharing>(),
    [source, setSource] = useState(''),
    [page, setPage] = useState(1),
    [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [version, setVersion] = useState(0);
  const epoch = useRef(0);
  useEffect(() => {
    if (!open && !dialog) return;
    const controller = new AbortController(),
      current = ++epoch.current;
    void api<Sharing>(
      `/links/${link.id}/sharing?${new URLSearchParams({ ...(source ? { sourceRoomId: source } : {}), page: String(page) })}`,
      'GET',
      undefined,
      controller.signal,
    )
      .then((value) => {
        if (current === epoch.current) setSharing(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e));
      });
    return () => controller.abort();
  }, [open, dialog, link.id, link.status, source, page, version]);
  async function change(path: string, method: string, body?: unknown) {
    setBusy(true);
    setError('');
    try {
      await api(path, method, body);
      setVersion((v) => v + 1);
      setNotice('선택한 계정의 설정을 반영했어요.');
      setDialog(undefined);
      setAck(false);
      onChange();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const expired = link.status !== 'active' && link.expiresAt <= Date.now();
  const identity = (
    <p>
      플랫폼 {link.platform} · 수신 계정 {link.accountId ?? 'DM 확인 대기'} · 내 외부 사용자 ID{' '}
      {link.externalId ?? 'DM 확인 대기'}
    </p>
  );
  return (
    <div className="card account-link">
      <div className="toolbar">
        <strong>{link.platform}</strong>
        <span className="badge">
          {{ issued: 'DM 확인 대기', verified: '웹 최종 확인 대기', active: '연결됨' }[
            expired ? 'expired' : link.status
          ] ?? (expired ? '연결 코드 만료' : link.status)}
        </span>
      </div>
      {identity}
      {link.status === 'verified' && !expired && (
        <button
          className="primary"
          onClick={() => {
            setAck(false);
            setDialog('confirm');
          }}
        >
          이 계정이 맞아요 · 연결
        </button>
      )}
      {link.status === 'active' ? (
        <>
          <button onClick={() => setOpen((v) => !v)}>공유 방향과 기억 관리</button>
          <button onClick={() => setDialog('unlink')}>연결과 공유 해제</button>
        </>
      ) : (
        <button disabled={busy} onClick={() => void change(`/links/${link.id}`, 'DELETE')}>
          취소
        </button>
      )}
      {open && link.status === 'active' && (
        <section className="account-sharing">
          <h3>선택한 기억 → 이 계정의 개인 DM</h3>
          {identity}
          <p>
            출처에서 직접 선택한 기억만 이 계정의 개인 대화에 허용해요. 반대 방향 공유와 원문 병합은
            자동으로 이루어지지 않아요. 캐릭터와 표현 상한이 맞는 대화에서만 사용돼요.
          </p>
          <h4>현재 허용한 기억 {sharing?.impact.activeGrants ?? '확인 중'}건</h4>
          {sharing?.selected.map((m) => (
            <div className="card" key={m.memoryId}>
              <p>{m.text ?? '출처·만료·표현 상한으로 지금 읽을 수 없는 기억'}</p>
              <small>
                {m.sourceRoom
                  ? `${m.sourceRoom.name} · ${m.sourceRoom.characterId}`
                  : '사용 불가 출처'}
              </small>
              <button
                disabled={busy}
                onClick={() =>
                  void change(`/memories/${encodeURIComponent(m.memoryId)}/grants`, 'POST', {
                    identityId: sharing.target.identityId,
                    active: false,
                  })
                }
              >
                이 기억 공유 철회
              </button>
            </div>
          ))}
          <label>
            공유할 기억의 출처 대화
            <select
              disabled={busy}
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setPage(1);
                setSharing(undefined);
              }}
            >
              <option value="">출처 대화 선택</option>
              {sharing?.rooms.map((r) => (
                <option value={r.id} key={r.id}>
                  {r.name} · {r.platform} · {r.characterId}
                </option>
              ))}
            </select>
          </label>
          {sharing?.choices.items.map((m) => (
            <label className="check-label" key={m.id}>
              <input
                type="checkbox"
                aria-label={'이 계정에 공유: ' + m.text}
                checked={m.active}
                disabled={busy}
                onChange={(e) =>
                  void change(`/memories/${encodeURIComponent(m.id)}/grants`, 'POST', {
                    identityId: sharing.target.identityId,
                    active: e.target.checked,
                  })
                }
              />
              {m.text} · {m.characterId}
            </label>
          ))}
          {source && sharing?.choices.total === 0 && <p>공유 가능한 내 승인 기억이 없어요.</p>}
          <div className="toolbar">
            <button disabled={busy || page <= 1} onClick={() => setPage((p) => p - 1)}>
              공유 후보 이전
            </button>
            <span>
              {page}쪽 · {sharing?.choices.total ?? 0}건
            </span>
            <button
              disabled={busy || !sharing || page * 20 >= sharing.choices.total}
              onClick={() => setPage((p) => p + 1)}
            >
              공유 후보 다음
            </button>
          </div>
        </section>
      )}
      {dialog && (
        <Dialog
          label={dialog === 'confirm' ? '연결 계정 확인' : '연결과 공유 해제 확인'}
          onClose={() => {
            if (!busy) setDialog(undefined);
          }}
        >
          <h2>{dialog === 'confirm' ? '연결할 정확한 계정' : '해제 영향 확인'}</h2>
          {identity}
          {dialog === 'confirm' ? (
            <>
              <p>계정 연결만으로 기억 공유 권한을 추가하지 않아요.</p>
              <label className="check-label">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                표시된 플랫폼·수신 계정·사용자 ID가 내 계정과 일치해요
              </label>
              <button
                disabled={busy || !ack}
                onClick={() => void change(`/links/${link.id}/confirm`, 'POST', {})}
              >
                계정 연결 확정
              </button>
            </>
          ) : (
            <>
              <p>
                공유 권한 {sharing?.impact.activeGrants ?? '확인 중'}건과 대기 중인 공유 답변{' '}
                {sharing?.impact.pendingSharedAnswers ?? '확인 중'}건을 중지해요. 이미 전달한 외부
                메시지는 회수되지 않아요.
              </p>
              <button
                disabled={busy || !sharing}
                onClick={() => void change(`/links/${link.id}`, 'DELETE')}
              >
                이 계정 연결과 공유 해제 확정
              </button>
            </>
          )}
          <button disabled={busy} onClick={() => setDialog(undefined)}>
            취소
          </button>
        </Dialog>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
