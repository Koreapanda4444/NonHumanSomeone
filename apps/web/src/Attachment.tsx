import { useEffect, useState } from 'react';
import { Dialog } from './Dialog.js';
import { errorText } from './api.js';
export interface AttachmentFile {
  id: string;
  mime: string;
  name: string;
  expiresAt?: number;
}
export function Attachment({ file, compact = false }: { file: AttachmentFile; compact?: boolean }) {
  const [failed, setFailed] = useState(false),
    [open, setOpen] = useState(false),
    [retry, setRetry] = useState(0),
    [text, setText] = useState<string>(),
    [error, setError] = useState(''),
    [expired, setExpired] = useState(file.expiresAt !== undefined && file.expiresAt <= Date.now());
  const image = file.mime.startsWith('image/'),
    url = '/api/v1/media/' + file.id;
  useEffect(() => {
    if (file.expiresAt === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const delay = file.expiresAt! - Date.now();
      if (delay <= 0) {
        setExpired(true);
        setOpen(false);
        setText(undefined);
      } else timer = setTimeout(check, Math.min(delay, 2147483647));
    };
    check();
    return () => clearTimeout(timer);
  }, [file.expiresAt]);
  useEffect(() => {
    if (!open || file.mime !== 'text/plain') return;
    const abort = new AbortController();
    void fetch(url, { signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw Error('파일이 만료되었거나 읽기 권한이 없어요.');
        const value = await response.text();
        if (!abort.signal.aborted)
          setText(
            value.slice(0, 8000) +
              (value.length > 8000 ? '\n… 미리보기는 8,000자까지 표시해요.' : ''),
          );
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => {
      abort.abort();
    };
  }, [open, file.id, retry]);
  if (expired || file.mime === 'expired')
    return (
      <div className="attachment unavailable" role="status">
        {file.name} · 만료되었거나 권한이 없는 파일
      </div>
    );
  return (
    <div className={'attachment ' + (compact ? 'draft-attachment' : '')}>
      {image && !failed && (
        <button
          type="button"
          className="image-preview-button"
          aria-label={file.name + ' 미리보기'}
          onClick={() => setOpen(true)}
        >
          <img
            loading="lazy"
            src={url + '?preview=' + retry}
            alt={file.name}
            onError={() => setFailed(true)}
          />
        </button>
      )}
      {failed ? (
        <>
          <span role="status">미리보기를 읽을 수 없어요. 만료·삭제·권한을 확인해 주세요.</span>
          <button
            type="button"
            onClick={() => {
              setRetry((n) => n + 1);
              setFailed(false);
            }}
          >
            미리보기 다시 시도
          </button>
        </>
      ) : (
        <a href={url} target="_blank" rel="noreferrer">
          {file.name}
        </a>
      )}
      {file.mime === 'text/plain' && (
        <button type="button" onClick={() => setOpen(true)}>
          텍스트 미리보기
        </button>
      )}
      {file.mime === 'application/pdf' && <small>PDF · 파일을 열어 확인할 수 있어요.</small>}
      {open && (
        <Dialog
          label={file.name + ' 미리보기'}
          onClose={() => {
            setOpen(false);
            setText(undefined);
            setError('');
          }}
        >
          <h2>{file.name}</h2>
          {image ? (
            <img
              className="full-preview"
              alt={file.name}
              src={url}
              onError={() => {
                setOpen(false);
                setFailed(true);
              }}
            />
          ) : (
            <pre className="text-preview">{text ?? '파일을 읽는 중…'}</pre>
          )}
          {error && <p role="alert">{error}</p>}
          <button
            onClick={() => {
              setOpen(false);
              setText(undefined);
            }}
          >
            미리보기 닫기
          </button>
        </Dialog>
      )}
    </div>
  );
}
