import { useEffect, useState } from 'react';
import { api, errorText } from './api.js';
interface Versions {
  groupId: string;
  activeId?: string;
  versions: { id: string; text: string; status: string; at: number; active: boolean }[];
}
export function AnswerVersions({
  turnId,
  own,
  revision,
  onChange,
}: {
  turnId: string;
  own: boolean;
  revision: number;
  onChange: () => void;
}) {
  const [open, setOpen] = useState(false),
    [result, setResult] = useState<Versions>(),
    [viewed, setViewed] = useState<string>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const load = (signal?: AbortSignal) =>
    api<Versions>(`/turns/${encodeURIComponent(turnId)}/versions`, 'GET', undefined, signal)
      .then((r) => {
        setResult(r);
        setViewed((current) =>
          current && r.versions.some((v) => v.id === current)
            ? current
            : (r.activeId ?? r.versions[0]?.id),
        );
      })
      .catch((e) => {
        if (!signal?.aborted) setError(errorText(e));
      });
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [open, turnId, revision]);
  const index = result?.versions.findIndex((v) => v.id === viewed) ?? -1,
    version = result?.versions[index];
  async function select() {
    if (!version) return;
    setBusy(true);
    try {
      setResult(
        await api<Versions>(`/turns/${encodeURIComponent(version.id)}/versions`, 'POST', {}),
      );
      onChange();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="answer-versions">
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        답변 버전
      </button>
      {open && (
        <section aria-label="답변 버전 목록">
          <p>
            활성 버전만 다음 대화 문맥에 사용해요. 버전을 골라도 외부 메시지를 다시 보내지 않아요.
          </p>
          {error && <p role="alert">{error}</p>}
          {result && version && (
            <>
              <div className="toolbar">
                <button
                  disabled={index <= 0}
                  onClick={() => setViewed(result.versions[index - 1]?.id)}
                >
                  이전 버전
                </button>
                <span>
                  {index + 1} / {result.versions.length} ·{' '}
                  {version.active ? '활성 답변' : '비활성 답변'}
                </span>
                <button
                  disabled={index >= result.versions.length - 1}
                  onClick={() => setViewed(result.versions[index + 1]?.id)}
                >
                  다음 버전
                </button>
              </div>
              <blockquote>{version.text || '사용할 수 없는 버전 · ' + version.status}</blockquote>
              {own && (
                <button
                  disabled={busy || version.active || version.status !== 'sent'}
                  onClick={() => void select()}
                >
                  이 답변을 활성화
                </button>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
