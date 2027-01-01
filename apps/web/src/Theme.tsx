import { useEffect, useState } from 'react';
export type ThemeMode = 'system' | 'light' | 'dark';
const key = 'nhs:theme';
function stored(): ThemeMode {
  try {
    const value = localStorage.getItem(key);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}
export function applyTheme(mode = stored()) {
  const resolved =
    mode === 'system'
      ? matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : mode;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.style.colorScheme = resolved;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', resolved === 'dark' ? '#15191e' : '#f7f8fb');
}
export function ThemeSelect() {
  const [mode, setMode] = useState<ThemeMode>(stored);
  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: dark)'),
      update = () => {
        const value = stored();
        setMode(value);
        applyTheme(value);
      };
    system.addEventListener('change', update);
    window.addEventListener('storage', update);
    window.addEventListener('nhs:theme', update);
    update();
    return () => {
      system.removeEventListener('change', update);
      window.removeEventListener('storage', update);
      window.removeEventListener('nhs:theme', update);
    };
  }, []);
  return (
    <label className="theme-control">
      화면 테마
      <select
        aria-label="화면 테마"
        value={mode}
        onChange={(e) => {
          const value = e.target.value as ThemeMode;
          try {
            localStorage.setItem(key, value);
          } catch {}
          setMode(value);
          applyTheme(value);
          window.dispatchEvent(new Event('nhs:theme'));
        }}
      >
        <option value="system">시스템 설정</option>
        <option value="light">밝은 테마</option>
        <option value="dark">어두운 테마</option>
      </select>
    </label>
  );
}
