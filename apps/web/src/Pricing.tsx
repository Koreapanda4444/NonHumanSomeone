import { useEffect, useState } from 'react';
import { api, errorText } from './api.js';
import type { PriceVersion } from '../../../packages/core/src/pricing.js';
interface CostPeriod {
  period: string;
  usage: {
    calls: number;
    totalTokens: number | null;
    images: number | null;
    audioSeconds: number | null;
  };
  estimated: { knownByCurrency: Record<string, number>; unknownCalls: number };
}
export function Pricing() {
  const [prices, setPrices] = useState<PriceVersion[]>([]),
    [report, setReport] = useState<{
      timezone: string;
      daily: CostPeriod[];
      monthly: CostPeriod[];
    }>(),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const load = () =>
    Promise.all([
      api<PriceVersion[]>('/admin/pricing'),
      api<NonNullable<typeof report>>('/admin/costs'),
    ])
      .then(([p, r]) => {
        setPrices(p);
        setReport(r);
      })
      .catch((e) => setError(errorText(e)));
  useEffect(() => {
    void load();
  }, []);
  return (
    <section className="card">
      <h2>요금표와 비용 추정</h2>
      <p>
        사용자가 등록한 단가와 기록된 사용량으로 계산해요. 실제 청구 금액은 연동되지 않았어요.
        단가나 사용량이 없으면 무료로 표시하지 않아요. 통화 간 환산은 하지 않아요.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget),
            value: Record<string, unknown> = {
              provider: String(d.get('provider')),
              model: String(d.get('model')),
              task: String(d.get('task')),
              currency: String(d.get('currency')).toUpperCase(),
              effectiveAt: Date.parse(String(d.get('effectiveAt')) + 'Z'),
            };
          for (const key of [
            'inputPerMillion',
            'outputPerMillion',
            'totalPerMillion',
            'perImage',
            'perAudioSecond',
          ])
            value[key] = String(d.get(key)).trim() === '' ? null : Number(d.get(key));
          void api('/admin/pricing', 'POST', value)
            .then(() => {
              setNotice('새 요금표 버전을 저장했어요. 기존 호출에 연결된 단가는 유지돼요.');
              return load();
            })
            .catch((e) => setError(errorText(e)));
        }}
      >
        <div className="form-grid">
          <label>
            요금 공급자
            <input name="provider" required pattern="[a-z][a-z0-9-]*" />
          </label>
          <label>
            요금 모델 ID
            <input name="model" required maxLength={160} />
          </label>
          <label>
            적용 작업
            <select name="task">
              {[
                '*',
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
          <label>
            통화
            <input name="currency" defaultValue="USD" required pattern="[A-Za-z]{3}" />
          </label>
          <label>
            적용 시작 (UTC)
            <input name="effectiveAt" type="datetime-local" required />
          </label>
          {[
            ['inputPerMillion', '입력 100만 토큰 단가'],
            ['outputPerMillion', '출력 100만 토큰 단가'],
            ['totalPerMillion', '총 100만 토큰 단가 (분리 단가와 함께 사용 불가)'],
            ['perImage', '이미지 1장 단가'],
            ['perAudioSecond', '음성 1초 단가'],
          ].map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                name={key}
                type="number"
                min={0}
                max={1000000}
                step="any"
                placeholder="미등록"
              />
            </label>
          ))}
        </div>
        <button>새 요금표 버전 등록</button>
      </form>
      <details>
        <summary>등록한 요금표 {prices.length}개</summary>
        {prices.map((p) => (
          <p key={p.id}>
            {p.provider} / {p.model} · {p.task} · v{p.version} · {p.currency} ·{' '}
            {new Date(p.effectiveAt).toISOString()}
          </p>
        ))}
      </details>
      {report && (
        <>
          <p>집계 시간대: {report.timezone}</p>
          {(['daily', 'monthly'] as const).map((period) => (
            <div key={period}>
              <h3>{period === 'daily' ? '일별' : '월별'} 실제 사용량과 추정 비용</h3>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>기간</th>
                      <th>호출</th>
                      <th>제공된 토큰</th>
                      <th>이미지 / 음성 초</th>
                      <th>추정 비용</th>
                      <th>비용 미확인</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report[period].map((r) => (
                      <tr key={r.period}>
                        <td>{r.period}</td>
                        <td>{r.usage.calls}</td>
                        <td>{r.usage.totalTokens ?? '미제공'}</td>
                        <td>
                          {r.usage.images ?? '미제공'} / {r.usage.audioSeconds ?? '미제공'}
                        </td>
                        <td>
                          {Object.entries(r.estimated.knownByCurrency)
                            .map(
                              ([c, n]) =>
                                `${n.toLocaleString('ko-KR', { maximumFractionDigits: 9 })} ${c}`,
                            )
                            .join(' · ') || '단가 또는 사용량 미등록'}
                        </td>
                        <td>{r.estimated.unknownCalls}건</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
