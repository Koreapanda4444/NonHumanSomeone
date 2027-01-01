import { useEffect, useState } from 'react';
import { api, errorText } from './api.js';
import { useTimezone } from './Timezone.js';
import type { Room } from './Workspace.js';
interface Asset {
  id: string;
  name: string;
  mime: string;
  expiresAt: number;
  createdAt?: number;
  sourceTurnId?: string;
  canDelete: boolean;
}
export function MediaGallery({ room }: { room: Room }) {
  const [page, setPage] = useState(1),
    [result, setResult] = useState<{ total: number; items: Asset[] }>(),
    [error, setError] = useState('');
  const zone = useTimezone();
  const load = () =>
    api<NonNullable<typeof result>>(`/rooms/${room.id}/media?page=${page}&pageSize=8`)
      .then(setResult)
      .catch((e) => setError(errorText(e)));
  useEffect(() => {
    setPage(1);
    setResult(undefined);
  }, [room.id]);
  useEffect(() => {
    const abort = new AbortController();
    void api<NonNullable<typeof result>>(
      `/rooms/${room.id}/media?page=${page}&pageSize=8`,
      'GET',
      undefined,
      abort.signal,
    )
      .then(setResult)
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => abort.abort();
  }, [room.id, page]);
  if (room.kind === 'temporary') return null;
  return (
    <details className="image-history">
      <summary>이 방의 이미지 이력 {result?.total ?? 0}개</summary>
      <button onClick={() => void load()}>이미지 새로고침</button>
      <div className="media-grid">
        {result?.items.map((a) => (
          <article className="card" key={a.id}>
            <a href={'/api/v1/media/' + a.id} target="_blank" rel="noreferrer">
              <img loading="lazy" src={'/api/v1/media/' + a.id} alt={a.name} />
            </a>
            <p>
              {a.name} · 만료 {new Date(a.expiresAt).toLocaleString('ko-KR', { timeZone: zone })}
            </p>
            {a.sourceTurnId && (
              <button
                onClick={() =>
                  document
                    .getElementById('turn-' + a.sourceTurnId)
                    ?.scrollIntoView({ block: 'center' })
                }
              >
                원 요청으로 이동
              </button>
            )}
            {a.canDelete && (
              <>
                <button
                  onClick={() =>
                    void api('/media/' + a.id, 'DELETE')
                      .then(load)
                      .catch((e) => setError(errorText(e)))
                  }
                >
                  이미지 삭제
                </button>
                <button
                  onClick={() =>
                    void api('/media/' + a.id, 'PATCH', { expiresAt: Date.now() + 3600000 })
                      .then(load)
                      .catch((e) => setError(errorText(e)))
                  }
                >
                  1시간 뒤 만료
                </button>
              </>
            )}
          </article>
        ))}
      </div>
      {result?.total === 0 && <p>보관 중인 이미지가 없어요.</p>}
      <div className="toolbar">
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>
          이전 이미지
        </button>
        <span>{page}쪽</span>
        <button disabled={!result || page * 8 >= result.total} onClick={() => setPage(page + 1)}>
          다음 이미지
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
