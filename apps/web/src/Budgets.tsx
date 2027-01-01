import { useEffect, useState } from 'react';
import { api, errorText } from './api.js';
import type { BudgetRule } from '../../../packages/core/src/budgets.js';
const fields = [
  ['dailyCalls', '일일 호출'],
  ['dailyTokens', '일일 토큰'],
  ['dailyImages', '일일 이미지'],
  ['dailyAudioSeconds', '일일 음성 초'],
  ['dailyCost', '일일 추정 비용'],
] as const;
export function Budgets({ admin = false }: { admin?: boolean }) {
  const [rules, setRules] = useState<{ id: string; value: BudgetRule }[]>([]),
    [zone, setZone] = useState('UTC'),
    [users, setUsers] = useState<{ id: string; name: string }[]>([]),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const load = () =>
    api<{ rules: typeof rules; timezone: string }>(admin ? '/admin/budgets' : '/budgets')
      .then((r) => {
        setRules(r.rules);
        setZone(r.timezone);
      })
      .catch((e) => setError(errorText(e)));
  useEffect(() => {
    void load();
    if (admin)
      void api<typeof users>('/directory')
        .then(setUsers)
        .catch(() => {});
  }, [admin]);
  return (
    <section className="card">
      <h2>{admin ? '서버·사용자·작업별 예산' : '내 추가 예산 한도'}</h2>
      <p>
        예산 날짜는 서버 시간대 {zone}를 따라요. 빈 칸은 추가 제한 없음, 0은 해당 사용량을 허용하지
        않아요. 모든 호출을 막으려면 일일 호출을 0으로 설정해요. 동시에 진행하는 요청의 최대
        사용량을 먼저 예약하므로 남은 한도가 적으면 작은 요청도 보류될 수 있어요.
      </p>
      <p>
        실패·취소 후 사용량이 미제공이면 예약량을 유지해요. 비용 예산은 단가와 통화를 확인할 수
        있어야 적용돼요. 내 한도를 늘려도 소유자가 정한 서버·사용자·작업 한도를 넘을 수 없어요.
      </p>
      <details>
        <summary>적용 한도 {rules.length}개</summary>
        {rules.map((r) => (
          <p key={r.id}>
            {r.value.scope} ·{' '}
            {r.value.actorId
              ? (users.find((u) => u.id === r.value.actorId)?.name ?? '내 계정')
              : ''}{' '}
            {r.value.task ?? ''}:{' '}
            {fields.map(([k, label]) => `${label} ${r.value[k] ?? '추가 제한 없음'}`).join(' · ')}{' '}
            {r.value.currency ?? ''}
          </p>
        ))}
      </details>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget),
            value: Record<string, unknown> = {};
          for (const [k] of fields)
            value[k] = String(d.get(k)).trim() === '' ? null : Number(d.get(k));
          if (d.get('currency')) value.currency = String(d.get('currency')).toUpperCase();
          if (admin) {
            value.scope = String(d.get('scope'));
            if (value.scope === 'user') value.actorId = String(d.get('actorId'));
            if (value.scope === 'task') value.task = String(d.get('task'));
          }
          void api(admin ? '/admin/budgets' : '/budgets', 'PUT', value)
            .then(() => {
              setNotice('예산 한도를 저장했어요.');
              return load();
            })
            .catch((e) => setError(errorText(e)));
        }}
      >
        <div className="form-grid">
          {admin && (
            <>
              <label>
                예산 적용 범위
                <select name="scope">
                  <option value="server">서버 전체</option>
                  <option value="user">지정 사용자</option>
                  <option value="task">지정 작업</option>
                </select>
              </label>
              <label>
                예산 사용자
                <select name="actorId">
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                예산 작업
                <select name="task">
                  {[
                    'text',
                    'classification',
                    'summary',
                    'extraction',
                    'image',
                    'stt',
                    'tts',
                    'embedding',
                  ].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          {fields.map(([k, label]) => (
            <label key={k}>
              {label}
              <input
                name={k}
                type="number"
                min={0}
                step={k === 'dailyCost' || k === 'dailyAudioSeconds' ? 'any' : 1}
                placeholder="추가 제한 없음"
              />
            </label>
          ))}
          <label>
            비용 한도 통화
            <input name="currency" placeholder="USD 또는 KRW" pattern="[A-Za-z]{3}" />
          </label>
        </div>
        <button>예산 한도 저장</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
