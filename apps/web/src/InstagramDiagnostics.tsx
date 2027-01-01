import { useEffect, useState } from 'react';
import { api, errorText } from './api.js';
interface Result {
  mode: string;
  status: string;
  simulated: boolean;
  actualReadAttempted: boolean;
  externalAuthenticationVerified: boolean;
  at: number;
  checks: Record<string, string>;
  category: string | null;
  current?: boolean;
}
interface Status {
  configuration: string;
  missing: string[];
  accountId: string | null;
  webhookConfigured: boolean;
  publicMediaConfigured: boolean;
  imageSendDeclared: boolean;
  requiredPermissions: string[];
  permissionEnumeration: string;
  results: Result[];
}
export function InstagramDiagnostics() {
  const [status, setStatus] = useState<Status>(),
    [result, setResult] = useState<Result>(),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const load = () => api<Status>('/admin/instagram/diagnostics').then(setStatus);
  useEffect(() => {
    const abort = new AbortController();
    void api<Status>('/admin/instagram/diagnostics', 'GET', undefined, abort.signal)
      .then(setStatus)
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => abort.abort();
  }, []);
  async function run(mode: 'mock' | 'account') {
    setBusy(true);
    setError('');
    try {
      setResult(
        await api<Result>('/admin/instagram/diagnostics', 'POST', {
          mode,
          allowActualRead: mode === 'account' && consent,
        }),
      );
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card instagram-diagnostics">
      <h2>Instagram 기능 진단</h2>
      <p>
        이 화면을 열면 외부 요청은 발생하지 않아요. 모의 성공·계정 읽기 권한·실제 송수신은 각각 별도
        결과예요.
      </p>
      <p>
        설정: {status?.configuration ?? '확인 중'} · 수신 계정: {status?.accountId ?? '미설정'}
      </p>
      {!!status?.missing.length && <p>필요 설정: {status.missing.join(', ')}</p>}
      <p>
        Webhook 설정 {status?.webhookConfigured ? '있음' : '없음'} · 공개 미디어 URL{' '}
        {status?.publicMediaConfigured ? '있음' : '없음'} · 이미지 송신 운영자 선언{' '}
        {status?.imageSendDeclared ? '있음' : '없음'}
      </p>
      <p>
        필요 권한: {status?.requiredPermissions.join(', ')}. 대화 목록 읽기 성공도 메시지·이미지
        송신 성공을 보장하지 않아요. 전체 권한 목록은 미확인이에요.
      </p>
      <div className="toolbar">
        <button disabled={busy} onClick={() => void load().catch((e) => setError(errorText(e)))}>
          Instagram 진단 새로고침
        </button>
        <button disabled={busy} onClick={() => void run('mock')}>
          Instagram 모의 왕복 시험
        </button>
      </div>
      <label className="check">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        설정한 계정에 외부 읽기 요청 최대 2회 허용
      </label>
      <button disabled={busy || !consent} onClick={() => void run('account')}>
        Instagram 계정 읽기 진단
      </button>
      {result && (
        <div role="status">
          <strong>
            {result.mode} · {result.status} · {result.simulated ? '모의 검증' : '실제 읽기 검증'}
          </strong>
          <p>
            외부 요청 {result.actualReadAttempted ? '시도함' : '없음'} · 실제 계정 인증{' '}
            {result.externalAuthenticationVerified ? '확인' : '미확인'} · {result.category ?? ''}
          </p>
          <dl>
            {Object.entries(result.checks).map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <p>
        실제 송수신은 지정된 대상과 신선한 수신 메시지를 사용하는 별도 점검 도구로 확인해요.
        여기서는 메시지를 보내지 않아요.
      </p>
      {status?.results.some((r) => !r.current) && (
        <p>이전 설정에서 얻은 진단은 현재 연결의 성공으로 사용하지 않아요.</p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
