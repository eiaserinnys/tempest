export type StatusKind = 'login' | 'forbidden' | 'expired' | 'offline';

const COPY: Record<StatusKind, { title: string; detail: string | null; action: string }> = {
  login: { title: '편집기', detail: null, action: 'Google로 로그인' },
  forbidden: { title: '들어갈 수 없는 계정이에요', detail: null, action: '다른 계정으로 로그인' },
  expired: { title: '초대 링크가 끝났어요', detail: '링크를 보낸 사람에게 새 링크를 받아 주세요', action: '' },
  offline: { title: '서버에 연결하지 못했어요', detail: null, action: '다시 시도' },
};

export function StatusScreen({ kind, onRetry }: { kind: StatusKind; onRetry: () => void }) {
  const copy = COPY[kind];
  return (
    <main className="status-page">
      <section className="panel status">
        <div className="brand" aria-hidden="true">편</div>
        <h1 className="status-title">{copy.title}</h1>
        {copy.detail && <p className="meta selectable">{copy.detail}</p>}
        {(kind === 'login' || kind === 'forbidden') && <a className="btn lg primary" href="/auth/google">{copy.action}</a>}
        {kind === 'offline' && <button type="button" className="btn lg" onClick={onRetry}>{copy.action}</button>}
      </section>
    </main>
  );
}
