import { useEffect, useState } from 'react';
import { api } from './api.js';
export function useTimezone() {
  const [value, setValue] = useState('UTC');
  useEffect(() => {
    const load = () => {
      void api<{ timezone: string }>('/preferences')
        .then((p) => setValue(p.timezone))
        .catch(() => {});
    };
    load();
    window.addEventListener('nhs:preferences', load);
    return () => window.removeEventListener('nhs:preferences', load);
  }, []);
  return value;
}
