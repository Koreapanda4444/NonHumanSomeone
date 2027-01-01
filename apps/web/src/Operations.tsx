import { InstagramDiagnostics } from './InstagramDiagnostics.js';
import { OperationsOverview } from './OperationsOverview.js';
import { Dialog } from './Dialog.js';
import { ModelDiagnostics } from './ModelDiagnostics.js';
import { FallbackSettings } from './FallbackSettings.js';
import { Budgets } from './Budgets.js';
import { Pricing } from './Pricing.js';
import { ImageSettings } from './ImageSettings.js';
import { useTimezone } from './Timezone.js';
import { useEffect, useState } from 'react';
import { api, errorText } from './api.js';
interface Status {
  service: string;
  provider: string;
  model: string;
  modelRouteAvailable?: boolean;
  interruptedRequests: number;
  effectiveRooms?: {
    roomId: string;
    name: string;
    platform: string;
    characterId: string;
    mode: string;
    modeSource: string;
    length: string;
    relation: string;
    enabled: boolean;
    images: boolean;
  }[];
  platforms: Record<string, { enabled: boolean; connection: string }>;
  uncertainDeliveries: number;
}
interface Usage {
  calls: number;
  tokens: number;
  currencyCost: number | null;
  totals?: {
    totalTokens: number | null;
    unknownCalls: number;
    images: number | null;
    audioSeconds: number | null;
  };
  byProvider: Record<
    string,
    { calls: number; tokens: number; totalTokens: number | null; unknownCalls: number }
  >;
  errors: { id: string; category: string; at: number; provider: string }[];
}
interface Delivery {
  id: string;
  status: string;
  platform: string;
  remoteId?: string;
  reasonCode?: string;
}
interface BackupItem {
  id: string;
  createdAt: number;
  files: number;
}
export function OperationsPage() {
  const timezone = useTimezone();
  const [backups, setBackups] = useState<{ enabled: boolean; items: BackupItem[] }>({
    enabled: false,
    items: [],
  });
  const [classifier, setClassifier] = useState({
    enabled: false,
    hourlyCalls: 10,
    timeoutMs: 1500,
  });
  const [decisions, setDecisions] = useState<
    {
      id: string;
      roomId: string;
      at: number;
      behavior: string;
      reasonCode: string;
      classificationCalled: boolean;
      generationCalled: boolean;
    }[]
  >([]);
  const [backupNotice, setBackupNotice] = useState('');
  const [status, setStatus] = useState<Status>(),
    [usage, setUsage] = useState<Usage>(),
    [deliveries, setDeliveries] = useState<Delivery[]>([]),
    [settings, setSettings] = useState<{
      rating: number;
      limits: { dailyCalls: number };
      generation: { maxTokens: number };
      images?: { enabled: boolean; configured: boolean; provider: string; dailyLimit: number };
    }>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [selected, setSelected] = useState<Delivery>(),
    [remoteId, setRemoteId] = useState('');
  const load = () => {
    void api<typeof backups>('/admin/backups')
      .then(setBackups)
      .catch(() => {});
    void Promise.all([
      api<Status>('/admin/status'),
      api<Usage>('/admin/usage'),
      api<Delivery[]>('/admin/deliveries'),
      api<NonNullable<typeof settings>>('/admin/settings'),
      api<typeof classifier>('/admin/participation/classifier'),
      api<typeof decisions>('/admin/participation/decisions'),
    ])
      .then(([s, u, d, c, classifierValue, decisionRows]) => {
        setClassifier(classifierValue);
        setDecisions(decisionRows);
        setStatus(s);
        setUsage(u);
        setDeliveries(d);
        setSettings(c);
      })
      .catch((e) => setError(errorText(e)));
  };
  useEffect(() => {
    load();
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, []);
  async function change(path: string, method: string, body: unknown) {
    setBusy(true);
    try {
      await api(path, method, body);
      load();
      setNotice('운영 설정을 반영했어요.');
      setSelected(undefined);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel feature-page">
      <span className="eyebrow">OPERATIONS</span>
      <div className="toolbar">
        <h1>운영 상태</h1>
        <button onClick={load}>새로고침</button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <p>
        현재 텍스트 공급자:{' '}
        <strong>
          {status?.provider ?? '확인 중'} · {status?.model ?? ''}
        </strong>
        . 인증 정보와 개인 메시지 본문은 표시하지 않아요.
      </p>
      {status?.modelRouteAvailable === false && (
        <p role="status">
          기본 텍스트 모델 경로를 사용할 수 없어요. 아래 모델 설정에서 활성 모델을 다시 선택해
          주세요. 플랫폼 상태와 백업은 계속 확인할 수 있어요.
        </p>
      )}
      <p className="muted">
        재시작으로 중단된 요청: {status?.interruptedRequests ?? 0}건. 생성·발송 중이던 요청은 자동
        재생하지 않아요.
      </p>
      <OperationsOverview />
      <section className="card">
        <h2>자율 참여 판단</h2>
        <label>
          <input
            type="checkbox"
            checked={classifier.enabled}
            onChange={(e) => setClassifier({ ...classifier, enabled: e.target.checked })}
          />
          애매한 경우 모델 보조 판정 사용
        </label>
        <label>
          판정 시간당 상한
          <input
            type="number"
            min="0"
            max="1000"
            value={classifier.hourlyCalls}
            onChange={(e) => setClassifier({ ...classifier, hourlyCalls: Number(e.target.value) })}
          />
        </label>
        <label>
          판정 제한 시간(ms)
          <input
            type="number"
            min="10"
            max="5000"
            value={classifier.timeoutMs}
            onChange={(e) => setClassifier({ ...classifier, timeoutMs: Number(e.target.value) })}
          />
        </label>
        <button
          disabled={busy}
          onClick={() => void change('/admin/participation/classifier', 'PUT', classifier)}
        >
          판정 설정 적용
        </button>
        <p>최근 24시간 판단 최대 100건. 본문은 보관하지 않아요.</p>
        <ul>
          {decisions.slice(0, 10).map((d) => (
            <li key={d.id}>
              {status?.effectiveRooms?.find((r) => r.roomId === d.roomId)?.name ?? '대화'} ·{' '}
              {d.behavior} · {d.reasonCode} · 판정 호출 {d.classificationCalled ? '있음' : '없음'} ·
              생성 호출 {d.generationCalled ? '있음' : '없음'}
            </li>
          ))}
        </ul>
      </section>
      <InstagramDiagnostics />
      <div className="character-grid">
        {Object.entries(status?.platforms ?? {}).map(([name, p]) => (
          <section className="card" key={name}>
            <h2>{name}</h2>
            <span className="tag">{p.connection}</span>
            <p>{p.enabled ? '입력·알림 사용' : '입력·알림 중지'}</p>
            {name !== 'web' && (
              <button
                disabled={busy}
                onClick={() =>
                  void change(`/admin/platforms/${name}/reconnect`, 'POST', { delayMs: 1000 })
                }
              >
                연결 다시 시도 · 1초 후
              </button>
            )}
            <button
              disabled={busy}
              onClick={() =>
                void change('/admin/settings', 'PATCH', { platform: name, enabled: !p.enabled })
              }
            >
              {p.enabled ? '플랫폼 중지' : '다시 시작'}
            </button>
          </section>
        ))}
      </div>
      <section className="card">
        <h2>대화별 최종 적용값</h2>
        <p className="muted">
          캐릭터 기본값 → 전역 → 서버 → 방 순서로 문체를 적용해요. 상위 중지는 유지돼요.
        </p>
        {status?.effectiveRooms?.map((room) => (
          <div className="card" key={room.roomId}>
            <strong>{room.name}</strong>
            <p>
              {room.platform} · {room.characterId} · 길이 {room.length} · 관계 {room.relation}
            </p>
            <p>
              모드 {room.mode} · 적용 출처 {room.modeSource}
            </p>
            <p>
              응답 {room.enabled ? '사용' : '중지'} · 이미지 {room.images ? '사용' : '꺼짐'}
            </p>
          </div>
        ))}
      </section>
      <section className="card">
        <h2>사용량과 한도</h2>
        <div className="metric-grid">
          <div>
            <strong>{usage?.calls ?? 0}</strong>
            <span>누적 호출</span>
          </div>
          <div>
            <strong>{usage?.totals?.totalTokens ?? (usage?.calls ? '미제공' : 0)}</strong>
            {!!usage?.totals?.unknownCalls && (
              <small>사용량 미제공 {usage.totals.unknownCalls}건 포함</small>
            )}
            <span>기록된 토큰</span>
          </div>
          <div>
            <strong>{status?.uncertainDeliveries ?? 0}</strong>
            <span>미확정 전송</span>
          </div>
        </div>
        <p className="muted">
          통화 비용은 가격표를 설정하기 전에는 추정하지 않아요. 모의 공급자와 실제 사용량을 구분해
          확인하세요.
        </p>
        <table className="data-table">
          <thead>
            <tr>
              <th>공급자</th>
              <th>호출</th>
              <th>제공된 총 토큰</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(usage?.byProvider ?? {}).map(([p, u]) => (
              <tr key={p}>
                <td>{p}</td>
                <td>{u.calls}</td>
                <td>
                  {u.totalTokens ?? '미제공'}
                  {u.unknownCalls > 0 && <small> · 미제공 {u.unknownCalls}건</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {settings && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              void change('/admin/settings', 'PATCH', {
                dailyCalls: Number(data.get('dailyCalls')),
                maxTokens: Number(data.get('maxTokens')),
                rating: Number(data.get('rating')),
              });
            }}
          >
            <div className="form-grid">
              <label>
                하루 호출 한도
                <input
                  name="dailyCalls"
                  type="number"
                  min={1}
                  max={100000}
                  defaultValue={settings.limits.dailyCalls}
                  key={'calls' + settings.limits.dailyCalls}
                />
              </label>
              <label>
                호출당 출력 토큰 한도
                <input
                  name="maxTokens"
                  type="number"
                  min={80}
                  max={16384}
                  defaultValue={settings.generation.maxTokens}
                  key={'tokens' + settings.generation.maxTokens}
                />
              </label>
              <label>
                서버 표현 상한
                <select
                  name="rating"
                  defaultValue={settings.rating}
                  key={'rating' + settings.rating}
                >
                  {[0, 12, 15, 17].map((r) => (
                    <option key={r} value={r}>
                      {r === 0 ? '전체' : r}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button className="primary" disabled={busy}>
              한도 저장
            </button>
          </form>
        )}
      </section>
      <section className="card">
        <h2>이미지 생성</h2>
        <p>
          공급자: {settings?.images?.provider ?? 'disabled'} · 하루{' '}
          {settings?.images?.dailyLimit ?? 10}장
        </p>
        <p className="muted">
          {settings?.images?.configured
            ? '독립된 이미지 공급자가 설정돼 있어요.'
            : '서버에서 이미지 공급자·모델·키를 설정해야 사용할 수 있어요.'}
        </p>
        <label className="check-label">
          <input
            type="checkbox"
            checked={settings?.images?.enabled ?? false}
            disabled={busy}
            onChange={(e) =>
              void change('/admin/settings', 'PATCH', { imagesEnabled: e.target.checked })
            }
          />
          이미지 생성 사용
        </label>
      </section>
      <ModelDiagnostics />
      <FallbackSettings admin />
      <Budgets admin />
      <Pricing />
      <ImageSettings />
      <section className="card">
        <h2>전송 기록</h2>
        <p className="muted">
          미확정 결과는 외부 플랫폼의 실제 기록을 확인한 뒤 표시하세요. 이 작업은 메시지를 다시
          보내지 않아요.
        </p>
        {deliveries.length === 0 && <p>아직 전송 기록이 없어요.</p>}
        <table className="data-table">
          <thead>
            <tr>
              <th>플랫폼</th>
              <th>상태</th>
              <th>원격 참조</th>
              <th>확인</th>
            </tr>
          </thead>
          <tbody>
            {deliveries.map((d) => (
              <tr key={d.id}>
                <td>{d.platform}</td>
                <td>{d.status}</td>
                <td className="break-word">{d.remoteId ?? '—'}</td>
                <td>
                  {d.status === 'unknown' && (
                    <button
                      onClick={() => {
                        setSelected(d);
                        setRemoteId('');
                      }}
                    >
                      실제 기록 대조
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="card">
        <h2>최근 오류</h2>
        {usage?.errors.length ? (
          usage.errors
            .slice(-20)
            .reverse()
            .map((e) => (
              <p key={e.id}>
                {e.provider} · {e.category} ·{' '}
                {new Date(e.at).toLocaleString('ko-KR', { timeZone: timezone })}
              </p>
            ))
        ) : (
          <p>기록된 공급자 오류가 없어요.</p>
        )}
      </section>
      <section className="card">
        <h2>백업과 복구</h2>
        <p className="restore-state">
          복구 상태: 실행 전 · 웹에서는 무결성과 복구 조건만 확인합니다.
        </p>
        <p>DB 스냅샷과 필요한 파일을 보관해요. 기본 보존 기간은 7일이에요.</p>
        <button
          disabled={busy || !backups.enabled}
          onClick={() => {
            setBusy(true);
            void api('/admin/backups', 'POST', {})
              .then(() => {
                load();
                setBackupNotice('백업을 생성했어요.');
              })
              .catch((e) => setError(errorText(e)))
              .finally(() => setBusy(false));
          }}
        >
          지금 백업
        </button>
        {backupNotice && <p role="status">{backupNotice}</p>}
        {backups.items.map((b) => (
          <div className="card" key={b.id}>
            <strong>{new Date(b.createdAt).toLocaleString('ko-KR', { timeZone: timezone })}</strong>
            <p className="muted">
              {b.id} · 파일 {b.files}개
            </p>
            <button
              disabled={busy}
              onClick={() => {
                void api<{ restrictionsAfterSnapshot: number }>(
                  `/admin/backups/${b.id}/verify`,
                  'POST',
                  {},
                )
                  .then((r) =>
                    setBackupNotice(
                      `실제 복구는 실행하지 않았어요. 서비스 중지와 새 데이터 폴더가 필요해요. 무결성 확인 완료 · 스냅샷 이후 제한 변경 ${r.restrictionsAfterSnapshot}건을 복구 시 다시 적용해요.`,
                    ),
                  )
                  .catch((e) => setError(errorText(e)));
              }}
            >
              무결성 · 복구 조건 확인
            </button>
          </div>
        ))}
        <p className="muted">
          복구는 서비스를 중지하고 새 데이터 폴더에서 실행해요. 최신 삭제·연결 해제 기록과 검증된
          백업이 모두 필요해요. 복구 후 모든 외부 전송과 계정 공유는 꺼진 상태예요. 서버의 복구
          설명서를 따라 다시 확인해 주세요.
        </p>
      </section>
      {selected && (
        <Dialog label="전송 결과 확인" onClose={() => setSelected(undefined)}>
          <h2>외부 전송 기록을 확인했나요?</h2>
          <label>
            확인한 원격 메시지 ID · 선택
            <input value={remoteId} onChange={(e) => setRemoteId(e.target.value)} />
          </label>
          <div className="toolbar">
            <button
              disabled={busy}
              onClick={() =>
                void change(`/admin/deliveries/${encodeURIComponent(selected.id)}`, 'PATCH', {
                  status: 'sent',
                  ...(remoteId ? { remoteId } : {}),
                })
              }
            >
              전송된 것을 확인했어요
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void change(`/admin/deliveries/${encodeURIComponent(selected.id)}`, 'PATCH', {
                  status: 'failed',
                })
              }
            >
              전송되지 않은 것을 확인했어요
            </button>
            <button onClick={() => setSelected(undefined)}>취소</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
