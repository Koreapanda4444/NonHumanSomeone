import { useEffect, useState } from 'react';
import { api, errorText } from './api.js';
interface Pair {
  id: string;
  primary: string;
  secondary: string;
  tasks: ('text' | 'summary' | 'extraction')[];
  from?: string;
  to?: string;
}
interface Policy {
  enabled: boolean;
  maxAttempts: number;
  pairs: Pair[];
}
export function FallbackSettings({ admin = false }: { admin?: boolean }) {
  const [policy, setPolicy] = useState<Policy>(),
    [view, setView] = useState<{
      serverEnabled: boolean;
      consent: { enabled: boolean; pairIds: string[] };
      pairs: Pair[];
    }>(),
    [models, setModels] = useState<
      { id: string; modelId: string; provider: string; family: string; enabled: boolean }[]
    >([]),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const load = () => {
    if (admin)
      return Promise.all([
        api<Policy>('/admin/models/fallback'),
        api<{ models: typeof models }>('/admin/models'),
      ]).then(([p, m]) => {
        setPolicy(p);
        setModels(m.models.filter((x) => x.family === 'text' && x.enabled));
      });
    return api<NonNullable<typeof view>>('/models/fallback').then(setView);
  };
  useEffect(() => {
    void load().catch((e) => setError(errorText(e)));
  }, [admin]);
  const save = (next: Policy) =>
    api<Policy>('/admin/models/fallback', 'PUT', next)
      .then((v) => {
        setPolicy(v);
        setNotice('대체 공급자 정책을 저장했어요.');
      })
      .catch((e) => setError(errorText(e)));
  return (
    <section className="card">
      <h2>{admin ? '허용할 대체 공급자 조합' : '내 대체 공급자 동의'}</h2>
      <p>
        기본은 꺼짐이에요. 선택한 조합에 동의하면 일시 장애 때 같은 대화 자료를 대체 공급자에게도
        보낼 수 있어요. 인증·결제·한도·거부 오류와 출력 시작 후에는 전환하지 않아요. 전체 호출은
        최대 3회이며 판단 작업은 1회만 사용해요.
      </p>
      {admin && policy && (
        <>
          <label className="check-label">
            <input
              type="checkbox"
              checked={policy.enabled}
              onChange={(e) => void save({ ...policy, enabled: e.target.checked })}
            />
            관리자가 승인한 조합 사용 허용
          </label>
          <label>
            전체 최대 시도 횟수
            <select
              value={policy.maxAttempts}
              onChange={(e) => void save({ ...policy, maxAttempts: Number(e.target.value) })}
            >
              {[1, 2, 3].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <p>최대 1회이면 다른 공급자로 전환할 여유가 없어요.</p>
          {policy.pairs.map((p) => (
            <p key={p.id}>
              {p.primary} → {p.secondary} · {p.tasks.join(', ')}{' '}
              <button
                onClick={() =>
                  void save({ ...policy, pairs: policy.pairs.filter((x) => x.id !== p.id) })
                }
              >
                조합 제거
              </button>
            </p>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget);
              void save({
                ...policy,
                pairs: [
                  ...policy.pairs,
                  {
                    id: crypto.randomUUID().replace(/^./, 'p'),
                    primary: String(d.get('primary')),
                    secondary: String(d.get('secondary')),
                    tasks: d.getAll('tasks') as Pair['tasks'],
                  },
                ],
              });
            }}
          >
            <div className="form-grid">
              <label>
                원래 모델
                <select name="primary">
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} · {m.provider}/{m.modelId}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                대체 모델
                <select name="secondary">
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} · {m.provider}/{m.modelId}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {['text', 'summary', 'extraction'].map((t) => (
              <label className="check-label" key={t}>
                <input name="tasks" value={t} type="checkbox" defaultChecked={t === 'text'} />
                {
                  (
                    { text: '일반 대화', summary: '요약', extraction: '기억 추출' } as Record<
                      string,
                      string
                    >
                  )[t]
                }
              </label>
            ))}
            <button>대체 조합 추가</button>
          </form>
        </>
      )}
      {!admin && view && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void api('/models/fallback', 'PUT', view.consent)
              .then(() => {
                setNotice('내 대체 공급자 동의를 저장했어요.');
                return load();
              })
              .catch((e) => setError(errorText(e)));
          }}
        >
          <p>서버 정책: {view.serverEnabled ? '활성화' : '꺼짐'}</p>
          <label className="check-label">
            <input
              type="checkbox"
              checked={view.consent.enabled}
              onChange={(e) =>
                setView({ ...view, consent: { ...view.consent, enabled: e.target.checked } })
              }
            />
            아래에서 선택한 조합에 한해 대체 전송에 동의
          </label>
          {view.pairs.map((p) => (
            <label className="check-label" key={p.id}>
              <input
                type="checkbox"
                checked={view.consent.pairIds.includes(p.id)}
                onChange={(e) =>
                  setView({
                    ...view,
                    consent: {
                      ...view.consent,
                      pairIds: e.target.checked
                        ? [...view.consent.pairIds, p.id]
                        : view.consent.pairIds.filter((id) => id !== p.id),
                    },
                  })
                }
              />
              {p.from} ({p.primary}) → {p.to} ({p.secondary}) · {p.tasks.join(', ')}
            </label>
          ))}
          {view.pairs.length === 0 && <p>관리자가 허용한 조합이 없어요.</p>}
          <button>내 동의 저장</button>
        </form>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
