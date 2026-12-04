export type StatusKind = 'login' | 'forbidden' | 'expired' | 'invite-ended' | 'offline';

const COPY: Record<StatusKind, { title: string; detail: string | null }> = {
  login: { title: '편집기', detail: null },
  forbidden: { title: '들어갈 수 없는 계정이에요', detail: null },
  expired: { title: '초대 링크가 끝났어요', detail: '링크를 보낸 사람에게 새 링크를 받아 주세요' },
  'invite-ended': { title: '초대 링크가 끝났어요', detail: '디렉터에게 새 링크를 받아 주세요' },
  offline: { title: '서버에 연결하지 못했어요', detail: null },
};

export function StatusScreen({ kind, onRetry }: { kind: StatusKind; onRetry: () => void }) {
  const copy = COPY[kind];
  return (
    <main className="status-page">
      <section className="panel status">
        <div className="brand" aria-hidden="true">편</div>
        <h1 className="status-title">{copy.title}</h1>
        {copy.detail && <p className="meta selectable">{copy.detail}</p>}
        {kind === 'login' && <a className="btn lg primary" href="/auth/google">Google로 로그인</a>}
        {kind === 'forbidden' && <a className="btn lg primary" href="/auth/google">다른 계정으로 로그인</a>}
        {kind === 'invite-ended' && <a className="status-link meta" href="/auth/google">디렉터 로그인</a>}
        {kind === 'offline' && <button type="button" className="btn lg" onClick={onRetry}>다시 시도</button>}
      </section>
    </main>
  );
}
