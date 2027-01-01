import { useEffect, useState } from 'react';
import { api, errorText } from './api.js';
import type {
  ImageSettingsView,
  ImageConfiguration,
} from '../../../packages/core/src/image-settings.js';
export function ImageSettings() {
  const [view, setView] = useState<ImageSettingsView>(),
    [draft, setDraft] = useState<ImageConfiguration>(),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  useEffect(() => {
    void api<ImageSettingsView>('/admin/images')
      .then((v) => {
        setView(v);
        setDraft(v.current);
      })
      .catch((e) => setError(errorText(e)));
  }, []);
  const support = view?.providers.find((p) => p.name === draft?.provider);
  return (
    <section className="card">
      <h2>이미지 공급자 설정</h2>
      <p>
        텍스트 모델과 별도로 저장해요. 인증 정보는 서버 설정에서만 관리해요. 화면을 여는 동안 생성
        호출은 하지 않아요.
      </p>
      {draft && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void api<ImageSettingsView>('/admin/images', 'PUT', draft)
              .then((v) => {
                setView(v);
                setDraft(v.current);
                setNotice('이미지 설정을 반영했어요.');
              })
              .catch((e) => setError(errorText(e)));
          }}
        >
          <div className="form-grid">
            <label>
              이미지 공급자
              <select
                value={draft.provider}
                onChange={(e) => {
                  const provider = e.target.value as ImageConfiguration['provider'];
                  setDraft({
                    ...draft,
                    provider,
                    model: view?.providers.find((p) => p.name === provider)?.model ?? '',
                    format: 'auto',
                    size: 'auto',
                  });
                }}
              >
                <option value="disabled">사용 안 함</option>
                {view?.providers.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name} · {p.configured ? '인증 설정됨' : '인증 미설정'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              이미지 모델 ID
              <input
                value={draft.model}
                maxLength={160}
                onChange={(e) => setDraft({ ...draft, model: e.target.value })}
              />
            </label>
            <label>
              이미지 형식
              <select
                value={draft.format}
                onChange={(e) =>
                  setDraft({ ...draft, format: e.target.value as ImageConfiguration['format'] })
                }
              >
                {(support?.capabilities.formats ?? ['auto']).map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              이미지 크기
              <select
                value={draft.size}
                onChange={(e) =>
                  setDraft({ ...draft, size: e.target.value as ImageConfiguration['size'] })
                }
              >
                {(support?.capabilities.sizes ?? ['auto']).map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              이미지 일일 호출 한도
              <input
                type="number"
                min={1}
                max={1000}
                value={draft.dailyLimit}
                onChange={(e) => setDraft({ ...draft, dailyLimit: Number(e.target.value) })}
              />
            </label>
          </div>
          <button>이미지 설정 저장</button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
