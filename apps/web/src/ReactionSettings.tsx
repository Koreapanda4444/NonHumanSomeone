import { useEffect, useState } from 'react';
import { api, errorText } from './api.js';
import type { Room } from './Workspace.js';
import type { User } from './api.js';
import type { ReactionAsset } from '../../../packages/core/src/reactions.js';
export function ReactionSettings({ room, user }: { room: Room; user: User }) {
  const [state, setState] = useState<{ enabled: boolean; assets: ReactionAsset[] }>(),
    [media, setMedia] = useState<{ id: string; name: string; mime: string }[]>([]),
    [error, setError] = useState('');
  const owner = room.ownerId === user.id || user.role === 'owner';
  useEffect(() => {
    const abort = new AbortController();
    void Promise.all([
      api<NonNullable<typeof state>>(`/rooms/${room.id}/reactions`, 'GET', undefined, abort.signal),
      api<{ items: typeof media }>(
        `/rooms/${room.id}/media?pageSize=50`,
        'GET',
        undefined,
        abort.signal,
      ),
    ])
      .then(([s, m]) => {
        setState(s);
        setMedia(m.items);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => abort.abort();
  }, [room.id]);
  const save = (assets: ReactionAsset[]) =>
    api<{ assets: ReactionAsset[] }>(`/rooms/${room.id}/reactions/assets`, 'PUT', { assets })
      .then((v) => setState((s) => (s ? { ...s, assets: v.assets } : s)))
      .catch((e) => setError(errorText(e)));
  return (
    <section className="card">
      <h2>반응과 스티커</h2>
      {state && (
        <>
          <label className="check-label">
            <input
              type="checkbox"
              checked={state.enabled}
              onChange={(e) =>
                void api<{ enabled: boolean }>(`/rooms/${room.id}/reactions`, 'PATCH', {
                  enabled: e.target.checked,
                })
                  .then((v) => setState({ ...state, ...v }))
                  .catch((e) => setError(errorText(e)))
              }
            />
            이 방에서 내 메시지에 이모지·GIF·스티커 반응 허용
          </label>
          <p>
            지원하지 않는 전송에서는 짧은 텍스트로 답해요. 전송 여부가 불확실하면 자동 재전송하지
            않아요.
          </p>
          {state.assets.map((a) => (
            <p key={a.id}>
              {a.kind} · {a.emoji ?? media.find((m) => m.id === a.mediaId)?.name ?? '첨부 이미지'} ·{' '}
              {a.platforms.join(', ')}{' '}
              {owner && (
                <button onClick={() => void save(state.assets.filter((x) => x.id !== a.id))}>
                  반응 제거
                </button>
              )}
            </p>
          ))}
          {owner && room.kind !== 'temporary' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const d = new FormData(e.currentTarget),
                  kind = d.get('kind') as ReactionAsset['kind'];
                void save([
                  ...state.assets,
                  {
                    id: crypto.randomUUID(),
                    kind,
                    platforms: [room.platform],
                    ...(kind === 'emoji'
                      ? { emoji: String(d.get('emoji')) }
                      : { mediaId: String(d.get('media')) }),
                  },
                ]);
              }}
            >
              <label>
                반응 종류
                <select name="kind">
                  <option value="emoji">이모지</option>
                  <option value="gif" disabled={room.platform === 'instagram'}>
                    GIF
                  </option>
                  <option value="sticker" disabled={room.platform === 'instagram'}>
                    이미지 스티커
                  </option>
                </select>
              </label>
              <label>
                이모지
                <input name="emoji" defaultValue="👍" maxLength={16} />
              </label>
              <label>
                이 방에서 허용할 이미지
                <select name="media">
                  <option value="">이미지 선택</option>
                  {media.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.mime})
                    </option>
                  ))}
                </select>
              </label>
              <button>반응 후보 추가</button>
            </form>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
