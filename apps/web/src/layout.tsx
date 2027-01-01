import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { User } from './api.js';
import { ThemeSelect } from './Theme.js';
function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query),
      update = () => setMatches(media.matches);
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}
export function Shell({
  user,
  onLogout,
  sidebar,
  children,
  details,
  title = '대화',
}: {
  user: User;
  onLogout: () => void;
  sidebar?: ReactNode;
  children?: ReactNode;
  details?: ReactNode;
  title?: string;
}) {
  const [drawer, setDrawer] = useState(false),
    [detail, setDetail] = useState(false),
    small = useMedia('(max-width: 720px)'),
    compact = useMedia('(max-width: 1199px)'),
    sidebarRef = useRef<HTMLElement>(null),
    detailRef = useRef<HTMLElement>(null),
    menuButton = useRef<HTMLButtonElement>(null),
    detailButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!small) setDrawer(false);
  }, [small]);
  useEffect(() => {
    const panel =
      small && drawer ? sidebarRef.current : compact && detail ? detailRef.current : null;
    if (!panel) return;
    const opener = small && drawer ? menuButton.current : detailButton.current,
      focusable = () =>
        [
          ...panel.querySelectorAll<HTMLElement>(
            'button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]',
          ),
        ].filter((e) => e.getClientRects().length > 0),
      first = focusable()[0];
    first?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDrawer(false);
        setDetail(false);
      }
      if (e.key === 'Tab') {
        const items = focusable(),
          start = items[0],
          end = items.at(-1);
        if (e.shiftKey && document.activeElement === start) {
          e.preventDefault();
          end?.focus();
        } else if (!e.shiftKey && document.activeElement === end) {
          e.preventDefault();
          start?.focus();
        }
      }
    };
    document.addEventListener('keydown', trap);
    return () => {
      document.removeEventListener('keydown', trap);
      opener?.focus();
    };
  }, [drawer, detail, small, compact]);
  const overlay = (small && drawer) || (compact && detail);
  return (
    <div
      className={'workspace ' + (detail ? 'details-visible' : '')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setDrawer(false);
          setDetail(false);
        }
      }}
    >
      <a className="skip-link" href="#main-content">
        본문으로 건너뛰기
      </a>
      {overlay && (
        <button
          className="drawer-backdrop"
          aria-label="열린 패널 닫기"
          tabIndex={-1}
          onClick={() => {
            setDrawer(false);
            setDetail(false);
          }}
        />
      )}
      <aside
        ref={sidebarRef}
        id="nhs-sidebar"
        role={small && drawer ? 'dialog' : undefined}
        aria-modal={small && drawer ? true : undefined}
        aria-label="대화 목록과 도구"
        aria-hidden={small && !drawer ? true : undefined}
        inert={compact && detail ? true : undefined}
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
        <ThemeSelect />
        <div className="account">
          <span>
            {user.name}
            <small>{user.role === 'owner' ? '소유자' : '멤버'}</small>
          </span>
          <button onClick={onLogout}>로그아웃</button>
        </div>
      </aside>
      <div
        className="main-column"
        id="main-content"
        role="main"
        aria-label={title}
        tabIndex={-1}
        inert={overlay ? true : undefined}
      >
        <header className="workspace-bar">
          <button
            ref={menuButton}
            className="navigation-toggle"
            aria-label="대화 목록 열기"
            aria-expanded={drawer}
            aria-controls="nhs-sidebar"
            onClick={() => {
              setDetail(false);
              setDrawer(!drawer);
            }}
          >
            ☰
          </button>
          <span>
            <b>Non-Human Someone</b>
            <span className="section-title" aria-live="polite">
              {title}
            </span>
          </span>
          <button
            ref={detailButton}
            aria-label="상세 설정 열기"
            aria-expanded={detail}
            aria-controls="nhs-details"
            onClick={() => {
              setDrawer(false);
              setDetail(!detail);
            }}
          >
            대화 정보
          </button>
        </header>
        {children ?? (
          <section className="empty">
            <div className="avatar">희</div>
            <h1>희수와 이야기해 보세요</h1>
            <p>대화와 기억은 선택한 공간 안에서 이어져요.</p>
          </section>
        )}
      </div>
      <aside
        ref={detailRef}
        id="nhs-details"
        role={compact && detail ? 'dialog' : undefined}
        aria-modal={compact && detail ? true : undefined}
        aria-label="대화 상세 설정"
        hidden={!detail}
        className={'details ' + (detail ? 'open' : '')}
      >
        <button className="panel-close" onClick={() => setDetail(false)}>
          상세 설정 닫기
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
