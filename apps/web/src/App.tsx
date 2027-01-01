import { ThemeSelect } from './Theme.js';
import { Workspace } from './Workspace.js';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, errorText, type User } from './api.js';
export function Login({ setup, onLogin }: { setup: boolean; onLogin: () => void }) {
  const [mode, setMode] = useState<'login' | 'setup' | 'invite'>(setup ? 'setup' : 'login'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const data = new FormData(e.currentTarget);
    const name = String(data.get('name')),
      password = String(data.get('password'));
    try {
      await api(
        mode === 'setup' ? '/session/setup' : mode === 'invite' ? '/invites/accept' : '/session',
        'POST',
        {
          name,
          password,
          ...(mode === 'setup'
            ? { setupToken: String(data.get('code')) }
            : mode === 'invite'
              ? { token: String(data.get('code')) }
              : {}),
        },
      );
      if (mode === 'invite') await api('/session', 'POST', { name, password });
      onLogin();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login">
      <div className="login-theme">
        <ThemeSelect />
      </div>
      <div className="wordmark">
        NHS <span>Non-Human Someone</span>
      </div>
      <section className="login-card">
        <span className="eyebrow">나만의 작은 대화 공간</span>
        <h1>
          {mode === 'setup'
            ? '처음 만나서 반가워요'
            : mode === 'invite'
              ? '초대받으셨나요?'
              : '이야기를 이어가요'}
        </h1>
        <p>
          {mode === 'setup'
            ? '서버의 초기 등록 코드로 소유자 계정을 만드세요.'
            : '소유자와 초대받은 사람만 이용할 수 있어요.'}
        </p>
        <form onSubmit={submit}>
          <label>
            이름
            <input name="name" required maxLength={80} autoComplete="username" />
          </label>
          <label>
            비밀번호
            <input
              name="password"
              type="password"
              required
              minLength={12}
              maxLength={256}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </label>
          {mode !== 'login' && (
            <label>
              {mode === 'setup' ? '초기 등록 코드' : '초대 코드'}
              <input name="code" required autoComplete="off" />
            </label>
          )}
          <button className="primary" disabled={busy}>
            {busy
              ? '확인 중…'
              : mode === 'login'
                ? '로그인'
                : mode === 'setup'
                  ? '계정 만들기'
                  : '초대 수락'}
          </button>
        </form>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!setup && (
          <button
            className="text-button"
            onClick={() => setMode(mode === 'login' ? 'invite' : 'login')}
          >
            {mode === 'login' ? '초대 코드로 시작하기' : '로그인으로 돌아가기'}
          </button>
        )}
      </section>
      <footer>희수와 함께하는 공간 · NHS Engine</footer>
    </main>
  );
}
export default function App() {
  const [session, setSession] = useState<{ user: User | null; setupRequired: boolean }>(),
    [error, setError] = useState('');
  const refresh = () => {
    api<{ user: User | null; setupRequired: boolean }>('/session')
      .then(setSession)
      .catch((e) => setError(errorText(e)));
  };
  useEffect(refresh, []);
  if (error)
    return (
      <main className="empty" role="alert">
        {error}
        <button
          onClick={() => {
            setError('');
            refresh();
          }}
        >
          다시 연결
        </button>
      </main>
    );
  if (!session) return <main className="empty">연결 중…</main>;
  if (!session.user) return <Login setup={session.setupRequired} onLogin={refresh} />;
  return (
    <Workspace
      user={session.user}
      onLogout={() => {
        void api('/session', 'DELETE')
          .finally(refresh)
          .catch(() => {});
      }}
    />
  );
}
