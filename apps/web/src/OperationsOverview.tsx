import { useEffect, useState } from 'react';
import { api, errorText } from './api.js';
import { useTimezone } from './Timezone.js';
import { localCandidates } from '../../../packages/core/src/relative-time.js';
import type { operationsOverview } from '../../../packages/core/src/operations-overview.js';
type Overview = ReturnType<typeof operationsOverview>;
export function OperationsOverview() {
  const timezone = useTimezone(),
    [result, setResult] = useState<Overview>(),
    [filters, setFilters] = useState({
      platform: '',
      actorId: '',
      characterId: '',
      provider: '',
      task: '',
      status: '',
      from: '',
      until: '',
    }),
    [applied, setApplied] = useState(''),
    [page, setPage] = useState(1),
    [version, setVersion] = useState(0),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    void api<Overview>(
      `/admin/overview?${applied}&page=${page}&pageSize=20`,
      'GET',
      undefined,
      abort.signal,
    )
      .then((value) => {
        setResult(value);
        setError('');
        if (page > 1 && value.records.length === 0)
          setPage(Math.max(1, Math.ceil(value.usage.calls / 20)));
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [applied, page, version]);
  useEffect(() => {
    const timer = setInterval(() => setVersion((v) => v + 1), 10000);
    return () => clearInterval(timer);
  }, []);
  function apply() {
    try {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (!value) continue;
        if (key === 'from' || key === 'until') {
          const times = localCandidates(value, timezone);
          if (times.length !== 1) throw Error('시간대에서 유효한 시작·종료 시각을 선택해 주세요.');
          params.set(key === 'from' ? 'fromAt' : 'untilAt', String(times[0]));
        } else params.set(key, value);
      }
      setApplied(params.toString());
      setPage(1);
      setVersion((v) => v + 1);
      setError('');
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <section className="card operational-overview">
      <h2>운영 집계</h2>
      <p>
        필터가 적용된 호출·오류·전송 동작을 저장소에서 직접 집계해요. 아래 모델·한도·가격표 설정은
        서버 전체에 적용됩니다.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
        className="form-grid"
      >
        {[
          ['platform', '운영 플랫폼'],
          ['actorId', '운영 사용자'],
          ['characterId', '운영 캐릭터'],
          ['provider', '운영 공급자'],
          ['task', '운영 작업'],
          ['status', '운영 호출 상태'],
        ].map(([key, label]) => (
          <label key={key}>
            {label}
            <select
              aria-label={label}
              value={filters[key as keyof typeof filters]}
              onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
            >
              <option value="">전체</option>
              {key === 'platform'
                ? ['web', 'discord', 'instagram', 'unscoped'].map((v) => (
                    <option key={v}>{v}</option>
                  ))
                : key === 'actorId'
                  ? result?.options.actors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} · {v.id.slice(-6)}
                      </option>
                    ))
                  : key === 'characterId'
                    ? result?.options.characters.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))
                    : (key === 'provider'
                        ? (result?.options.providers ?? [])
                        : key === 'task'
                          ? [
                              'text',
                              'classification',
                              'summary',
                              'extraction',
                              'image',
                              'stt',
                              'tts',
                              'embedding',
                            ]
                          : ['reserved', 'success', 'failed', 'cancelled', 'unknown']
                      ).map((v) => <option key={v}>{v}</option>)}
            </select>
          </label>
        ))}
        <label>
          운영 집계 시작 ({timezone})
          <input
            aria-label="운영 집계 시작"
            type="datetime-local"
            value={filters.from}
            onChange={(e) => setFilters({ ...filters, from: e.target.value })}
          />
        </label>
        <label>
          운영 집계 종료 (미포함)
          <input
            aria-label="운영 집계 종료"
            type="datetime-local"
            value={filters.until}
            onChange={(e) => setFilters({ ...filters, until: e.target.value })}
          />
        </label>
        <button>운영 필터 적용</button>
      </form>
      {loading && (
        <p role="status">
          운영 집계를 조회하고 있어요. 아래 값은 마지막으로 성공한 조회 결과입니다.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          <p>
            집계에 적용된 조건:{' '}
            {Object.entries(result.filter)
              .filter(([key]) => !['page', 'pageSize'].includes(key))
              .map(
                ([key, value]) =>
                  (
                    ({
                      platform: '플랫폼',
                      actorId: '사용자',
                      characterId: '캐릭터',
                      provider: '공급자',
                      task: '작업',
                      status: '호출 상태',
                      fromAt: '시작',
                      untilAt: '종료',
                    }) as { [key: string]: string }
                  )[key] +
                  ': ' +
                  (key === 'fromAt' || key === 'untilAt'
                    ? new Date(Number(value)).toLocaleString('ko-KR', { timeZone: timezone })
                    : key === 'actorId'
                      ? (result.options.actors.find((a) => a.id === value)?.name ?? value)
                      : key === 'characterId'
                        ? (result.options.characters.find((c) => c.id === value)?.name ?? value)
                        : value),
              )
              .join(' · ') || '전체'}
          </p>
          <p className="muted">
            조회 시각 {new Date(result.capturedAt).toLocaleString('ko-KR', { timeZone: timezone })}{' '}
            · unscoped는 미리보기·임시·삭제된 방 등 현재 방을 연결할 수 없는 호출입니다.
          </p>
          <div className="metric-grid">
            <div>
              <strong>{result.usage.calls}</strong>
              <span>필터 호출 · 모의 {result.usage.mockCalls}건</span>
            </div>
            <div>
              <strong>{result.usage.totalTokens ?? '미제공'}</strong>
              <span>확인된 토큰 합계 · 미제공 {result.usage.unreportedTokens}건</span>
            </div>
            <div>
              <strong>{result.delivery.unknown}</strong>
              <span>필터 미확정 전송 동작</span>
            </div>
          </div>
          <p>
            이미지 {result.usage.images ?? '미제공'}장 · 음성{' '}
            {result.usage.audioSeconds ?? '미제공'}초 · 소비량 미확정 예약{' '}
            {result.usage.uncertainReservations}건. 실패·취소를 무료 호출로 처리하지 않아요.
          </p>
          <p>
            추정 비용:{' '}
            {Object.entries(result.costs.knownByCurrency)
              .map(([currency, amount]) => `${currency} ${amount.toFixed(6)}`)
              .join(' · ') ||
              (result.usage.calls ? '등록된 단가로 계산 가능한 금액 없음' : '호출 없음')}{' '}
            · 비용 미확인 {result.costs.unknownCalls}건 · 실제 청구 금액은 확인하지 않았어요.
          </p>
          <h3>활성 캐릭터와 배정</h3>
          {result.activeCharacters.map((c) => (
            <p key={c.id}>
              {c.name} · v{c.revision} · 필터에 해당하는 방 {c.assignedRooms}개
            </p>
          ))}
          <p>
            필터 방 {result.rooms.length}개 · 전송 동작 {result.delivery.actions}개 (한 답변의
            조각은 각각의 동작입니다.)
          </p>
          <h3>적용 가능한 할당량 설정</h3>
          <p>
            설정 {result.budgets.length}건. 예산 상세 카드의 일일 예약·사용량과 함께 확인해 주세요.
          </p>
          <h3>필터의 최근 오류</h3>
          {result.errors.length ? (
            result.errors.map((e) => (
              <p key={e.id}>
                {e.provider} · {e.category} ·{' '}
                {new Date(e.at).toLocaleString('ko-KR', { timeZone: timezone })}
              </p>
            ))
          ) : (
            <p>해당 오류 없음</p>
          )}
          <details>
            <summary>필터 호출 기록 {result.usage.calls}건</summary>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>시각</th>
                    <th>플랫폼</th>
                    <th>공급자 / 작업</th>
                    <th>상태</th>
                    <th>제공된 토큰</th>
                  </tr>
                </thead>
                <tbody>
                  {result.records.map((r) => (
                    <tr key={r.id}>
                      <td>{new Date(r.at).toLocaleString('ko-KR', { timeZone: timezone })}</td>
                      <td>{r.platform}</td>
                      <td>
                        {r.provider} / {r.task ?? '미제공'}
                      </td>
                      <td>{r.status}</td>
                      <td>{r.totalTokens ?? '미제공'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="toolbar">
              <button disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
                이전 호출
              </button>
              <span>{page}쪽</span>
              <button
                disabled={page * 20 >= result.usage.calls}
                onClick={() => setPage((p) => p + 1)}
              >
                다음 호출
              </button>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
