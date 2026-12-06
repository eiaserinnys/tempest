import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Invite, type Project } from '../api';
import { refreshPeople } from '../people';
import type { Notice } from '../doc/types';
import { dayLabel } from '../final/data';
import { Check, NoticeBar } from '../ui/controls';
import { CopyLink } from '../ui/copy-link';
import { LoadError } from './projects';
import { useRadioGroup } from './radio';

const TERMS = ['7', '30', '90'] as const;
type List = { status: 'loading' } | { status: 'error' } | { status: 'ready'; invites: Invite[] };

export function InviteLinks({ projectId, projects }: { projectId: string; projects: Project[] }) {
  const [list, setList] = useState<List>({ status: 'loading' });
  const [name, setName] = useState('');
  const [picked, setPicked] = useState(() => new Set([projectId]));
  const [days, setDays] = useState<(typeof TERMS)[number]>('30');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const section = useRef<HTMLElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const termRadio = useRadioGroup(TERMS, days, setDays);
  const load = useCallback(() => {
    setList({ status: 'loading' });
    api.invites().then((invites) => setList({ status: 'ready', invites }), () => setList({ status: 'error' }));
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (made) section.current?.querySelector<HTMLButtonElement>(`[data-invite="${made}"] button`)?.focus(); }, [made]);

  const blank = !name.trim() || picked.size === 0;
  const toggle = (id: string, checked: boolean) => setPicked((old) => {
    const next = new Set(old);
    if (checked) next.add(id); else next.delete(id);
    return next;
  });
  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (blank || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const invite = await api.createInvite({ name: name.trim(), project_ids: [...picked], expires_days: Number(days) });
      if (list.status === 'ready') setList((old) => (old.status === 'ready' ? { ...old, invites: [...old.invites, { ...invite, ended: false }] } : old));
      else load();
      void refreshPeople(api.people);
      setName('');
      setMade(invite.id);
    } catch {
      setNotice({ kind: 'failed', text: '링크를 만들지 못했어요' });
    }
    setSaving(false);
  };
  const revoke = async (inviteId: string) => {
    setNotice(null);
    try {
      await api.revokeInvite(inviteId);
      setList((old) => (old.status === 'ready' ? { ...old, invites: old.invites.filter((i) => i.id !== inviteId) } : old));
      nameInput.current?.focus();
    } catch {
      setNotice({ kind: 'failed', text: '링크를 끊지 못했어요' });
    }
  };
  const live = list.status === 'ready' ? list.invites.filter((i) => !i.ended && i.project_ids.includes(projectId)).reverse() : [];

  return (
    <section ref={section} className="panel invite" aria-label="팀원 올리기 링크">
      <NoticeBar notice={notice} onClose={() => setNotice(null)} />
      <div className="up-head"><h2 className="section-label">팀원 올리기 링크</h2></div>
      <form className="stack g3 invite-form" onSubmit={create}>
        <input ref={nameInput} className="input lg" aria-label="받는 사람" placeholder="받는 사람 이름" value={name} onChange={(event) => setName(event.target.value)} />
        <div className="stack g1 invite-checks" role="group" aria-label="맡길 프로젝트">
          {projects.map((p) => <Check key={p.id} checked={picked.has(p.id)} onChange={(checked) => toggle(p.id, checked)}><span className="ell">{p.title}</span></Check>)}
        </div>
        <div className="row g3 invite-foot">
          <span className="meta">기한</span>
          <div className="seg" role="radiogroup" aria-label="기한">
            {TERMS.map((term) => <button key={term} type="button" className={term === days ? 'on' : undefined} {...termRadio(term)}>{term}일</button>)}
          </div>
          <button type="submit" className="btn primary" disabled={blank} aria-disabled={saving || undefined}>링크 만들기</button>
        </div>
      </form>
      {list.status === 'loading' && <InviteRowSkeleton />}
      {list.status === 'error' && <LoadError message="올리기 링크 목록을 불러오지 못했어요" onRetry={load} />}
      {live.length > 0 && <ul className="invite-list">{live.map((invite) => <InviteRow key={invite.id} invite={invite} onRevoke={() => void revoke(invite.id)} />)}</ul>}
    </section>
  );
}

function InviteRowSkeleton() {
  return (
    <div className="invite-row stack" aria-busy="true">
      <div className="stack g1">
        <div className="invite-name skeleton-text"><span className="skeleton line short" /></div>
        <div className="meta skeleton-text"><span className="skeleton line" /></div>
      </div>
      <div className="row"><span className="skeleton invite-bone grow" /><span className="skeleton invite-bone copy" /><span className="skeleton invite-bone end" /></div>
    </div>
  );
}

function InviteRow({ invite, onRevoke }: { invite: Invite; onRevoke: () => void }) {
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const close = () => { setAsking(false); opener.current?.focus(); };
  useEffect(() => {
    if (!asking) return;
    box.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node) && !opener.current?.contains(event.target as Node)) setAsking(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [asking]);
  return (
    <li className="invite-row stack" data-invite={invite.id}>
      <div className="stack g1">
        <strong className="invite-name ell" title={invite.name}>{invite.name}</strong>
        <span className="meta">프로젝트 {invite.project_ids.length}개<span className="sep" aria-hidden="true" />{dayLabel(new Date(invite.expires_at * 1000).toISOString())}까지</span>
      </div>
      <CopyLink url={invite.url}>
        <div className="anchor">
          <button ref={opener} type="button" className="btn" aria-haspopup="dialog" aria-expanded={asking} onClick={() => setAsking((open) => !open)}>끊기</button>
          {asking && (
            <div ref={box} className="pop undo-confirm" role="alertdialog" aria-label="링크 끊기" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
              <p>끊으면 받은 사람이 더 들어올 수 없어요</p>
              <div className="row pop-foot"><span className="sp" /><button type="button" className="btn" onClick={close}>취소</button><button type="button" className="btn primary" onClick={() => { close(); onRevoke(); }}>끊기</button></div>
            </div>
          )}
        </div>
      </CopyLink>
    </li>
  );
}
