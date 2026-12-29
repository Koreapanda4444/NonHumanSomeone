import { useState, type ReactNode } from 'react';
import type { User } from './api.js';
export function Shell({
  user,
  onLogout,
  sidebar,
  children,
  details,
}: {
  user: User;
  onLogout: () => void;
  sidebar?: ReactNode;
  children?: ReactNode;
  details?: ReactNode;
}) {
  const [drawer, setDrawer] = useState(false),
    [detail, setDetail] = useState(false);
  return (
    <div className="workspace">
      <aside
        className={'sidebar ' + (drawer ? 'open' : '')}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button')) setDrawer(false);
        }}
      >
        <div className="brand">
          NHS<span>Non-Human Someone</span>
          <button className="mobile-only" aria-label="목록 닫기" onClick={() => setDrawer(false)}>
            ×
          </button>
        </div>
        {sidebar}
        <div className="account">
          <span>
            {user.name}
            <small>{user.role === 'owner' ? '소유자' : '멤버'}</small>
          </span>
          <button onClick={onLogout}>로그아웃</button>
        </div>
      </aside>
      <div className="main-column">
        <header className="mobile-bar">
          <button aria-label="대화 목록 열기" onClick={() => setDrawer(!drawer)}>
            ☰
          </button>
          <span>Non-Human Someone</span>
          <button aria-label="상세 설정 열기" onClick={() => setDetail(!detail)}>
            ⋯
          </button>
        </header>
        {children ?? (
          <main className="empty">
            <div className="avatar">희</div>
            <h1>희수와 이야기해 보세요</h1>
            <p>대화와 기억은 선택한 공간 안에서 이어져요.</p>
          </main>
        )}
      </div>
      <aside className={'details ' + (detail ? 'open' : '')}>
        <button className="mobile-only" onClick={() => setDetail(false)}>
          닫기
        </button>
        {details ?? (
          <>
            <span className="eyebrow">현재 캐릭터</span>
            <h2>희수</h2>
            <p>일상과 창작에 관한 이야기를 나누는 가상 캐릭터</p>
            <div className="tag">전체 이용</div>
          </>
        )}
      </aside>
    </div>
  );
}
