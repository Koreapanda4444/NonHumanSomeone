import { useEffect, useState } from 'react';
export function ImageProposal({
  state = 'pending',
  expiresAt,
  own,
  busy,
  onConfirm,
  onCancel,
}: {
  state?: 'pending' | 'consumed' | 'cancelled' | 'expired';
  expiresAt: number;
  own: boolean;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [expired, setExpired] = useState(expiresAt <= Date.now());
  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);
  const status = state === 'pending' && expired ? 'expired' : state;
  if (status !== 'pending')
    return (
      <small role="status">
        이미지 확인: {{ consumed: '처리 완료', cancelled: '취소됨', expired: '만료됨' }[status]}
      </small>
    );
  if (!own) return <small>이미지를 요청한 사람의 확인 대기 중</small>;
  return (
    <div className="toolbar">
      <button disabled={busy} onClick={onConfirm}>
        확인 · 이미지 생성
      </button>
      <button disabled={busy} onClick={onCancel}>
        이미지 생성하지 않기
      </button>
      <small>외부 이미지 공급자를 사용하면 비용이 발생할 수 있어요.</small>
    </div>
  );
}
