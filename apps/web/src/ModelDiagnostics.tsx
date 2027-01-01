import { useEffect, useState } from 'react';
import { api, errorText, uploadFile } from './api.js';
interface Result {
  id: string;
  mode: string;
  success: boolean;
  actualCallAttempted: boolean;
  simulated: boolean;
  latencyMs: number;
  category: string | null;
  externalAuthenticationVerified: boolean;
  checks: Record<string, number | boolean>;
  current?: boolean;
}
interface Status {
  entry: { id: string; provider: string; modelId: string; family: string; tasks: string[] };
  configured: boolean;
  category: string | null;
  vision: boolean;
  stream: boolean;
  networkChecked: boolean;
  results: Result[];
}
export function ModelDiagnostics() {
  const [rows, setRows] = useState<Status[]>([]),
    [rooms, setRooms] = useState<{ id: string; name: string }[]>([]),
    [error, setError] = useState(''),
    [result, setResult] = useState<Result>(),
    [busy, setBusy] = useState(false);
  const load = async () => {
    await api('/admin/models');
    const [r, choices] = await Promise.all([
      api<Status[]>('/admin/models/diagnostics'),
      api<typeof rooms>('/rooms'),
    ]);
    setRows(r);
    setRooms(choices);
  };
  useEffect(() => {
    void load().catch((e) => setError(errorText(e)));
  }, []);
  return (
    <section className="card">
      <h2>모델 연결 시험과 장애 진단</h2>
      <p>
        이 화면을 여는 것만으로 추론 호출은 발생하지 않아요. 모의 시험은 대상 공급자의 인증이나 실제
        품질을 확인하지 않아요. 실제 시험은 선택한 대상에 한 번만 요청하며 유료 호출이 발생할 수
        있어요.
      </p>
      <button onClick={() => void load().catch((e) => setError(errorText(e)))}>
        모델 진단 상태 새로고침
      </button>
      {rows.map((row) => (
        <details className="card" key={row.entry.id}>
          <summary>
            {row.entry.id} · {row.entry.provider}/{row.entry.modelId} ·{' '}
            {row.configured ? '구성됨·실연동 미확인' : '미설정 또는 꺼짐'}
          </summary>
          <p>
            {row.entry.family} · 이미지 입력 {row.vision ? '설정됨' : '미지원'} · 스트림{' '}
            {row.stream ? '지원' : '미지원'} {row.category ?? ''}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget,
                button = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null,
                mode = button?.value ?? 'mock',
                d = new FormData(form);
              setBusy(true);
              setError('');
              void api<Result>(`/admin/models/${row.entry.id}/test`, 'POST', {
                mode,
                allowActualCall: d.get('consent') === 'on',
                task: String(d.get('task')),
                requestId: crypto.randomUUID(),
                ...(d.get('roomId') ? { roomId: String(d.get('roomId')) } : {}),
                ...(d.get('mediaId') ? { mediaId: String(d.get('mediaId')) } : {}),
              })
                .then((r) => {
                  setResult(r);
                  return load();
                })
                .catch((e) => setError(errorText(e)))
                .finally(() => setBusy(false));
            }}
          >
            <label>
              시험 작업
              <select name="task">
                {row.entry.tasks.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            {row.entry.family === 'speech' && (
              <>
                <label>
                  음성 시험 대화
                  <select name="roomId">
                    <option value="">대화 선택</option>
                    {rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  STT용 음성 파일 ID
                  <input name="mediaId" placeholder="STT 시험에만 필요" />
                </label>
                <label>
                  STT 음성 샘플 첨부
                  <input
                    type="file"
                    accept="audio/wav,audio/ogg,audio/webm"
                    onChange={(e) => {
                      const file = e.target.files?.[0],
                        form = e.currentTarget.form;
                      if (!file || !form) return;
                      const room = (form.elements.namedItem('roomId') as HTMLSelectElement).value;
                      if (!room) {
                        setError('음성 파일을 올릴 대화를 먼저 선택해줘.');
                        return;
                      }
                      setBusy(true);
                      void uploadFile(room, file)
                        .then((r) => {
                          (form.elements.namedItem('mediaId') as HTMLInputElement).value = r.id;
                        })
                        .catch((e) => setError(errorText(e)))
                        .finally(() => setBusy(false));
                    }}
                  />
                </label>
              </>
            )}
            <label className="check-label">
              <input name="consent" type="checkbox" />
              선택한 대상의 실제 호출과 발생 가능한 비용을 확인했어요.
            </label>
            <div className="toolbar">
              <button disabled={busy} value="mock">
                모의 흐름 시험
              </button>
              <button disabled={busy || !row.configured} value="live">
                실제 호출 시험
              </button>
            </div>
          </form>
          {row.entry.provider === 'ollama' && (
            <button
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void api<{ available: boolean; modelInstalled: boolean; error: string | null }>(
                  '/admin/models/ollama/status',
                  'POST',
                  {},
                )
                  .then((r) =>
                    setError(
                      r.available
                        ? `로컬 서버 응답 확인 · 선택 모델 ${r.modelInstalled ? '설치 확인' : '미설치'} · 추론 미검증`
                        : `로컬 서버 미확인: ${r.error}`,
                    ),
                  )
                  .catch((e) => setError(errorText(e)))
                  .finally(() => setBusy(false));
              }}
            >
              로컬 설치 상태만 확인
            </button>
          )}
          <ul>
            {row.results.map((r) => (
              <li key={r.id}>
                {r.mode === 'mock'
                  ? '모의 시험'
                  : r.simulated
                    ? '모의 HTTP 계약'
                    : '실제 호출 경로'}{' '}
                · {r.success ? '통과' : '실패'} · {r.latencyMs.toFixed(1)}ms ·{' '}
                {r.category ?? '오류 없음'} ·{' '}
                {r.current ? '현재 실행 설정' : '이전 실행 또는 설정 결과'}
              </li>
            ))}
          </ul>
        </details>
      ))}
      {result && (
        <p role="status">
          {result.mode === 'mock'
            ? '모의 흐름'
            : result.simulated
              ? '모의 HTTP 계약'
              : '실제 호출 경로'}{' '}
          {result.success ? '완료' : '실패'} · {result.latencyMs.toFixed(1)}ms ·{' '}
          {result.actualCallAttempted ? '모델 호출 시도' : '실제 외부 호출 확인 없음'} ·{' '}
          {result.category ?? '오류 없음'}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
