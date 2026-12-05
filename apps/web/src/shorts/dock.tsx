import type { ReactNode } from 'react';
import { lengthLabel } from '../doc/time';
import type { Cut, EditDoc, MediaViews, Scene } from '../doc/types';
import { VideoIcon } from '../icons';
import { useRadioGroup } from '../screens/radio';
import { SceneDrawer } from '../timeline/drawer';
import { fpsValue } from '../timeline/layout';
import type { AgentDraft } from './draft';
import { layoutLabel } from './layouts';
import { cuesOf } from './local-ops';
import { trackKind } from './summary';

export type DockTab = 'cuts' | 'changes' | 'library';
export type Marks = { changedOnly: boolean; added: Set<string>; fixed: Set<string> };

export function markClass(key: string, marks: Marks) {
  if (!marks.changedOnly) return '';
  if (marks.fixed.has(key)) return ' fixed';
  return marks.added.has(key) ? ' changed' : ' quiet';
}

type CutsProps = { doc: EditDoc; selected: string | null; onSelect: (cut: Cut) => void; label: (cut: Cut) => string; thumb: (cut: Cut) => string | null; marks: Marks };

function CutList({ doc, selected, onSelect, label, thumb, marks }: CutsProps) {
  const fps = fpsValue(doc.sequence.fps);
  const cuts = [...doc.cuts].sort((a, b) => a.seq_in - b.seq_in);
  if (!cuts.length) return <div className="dock-empty"><span className="t">컷이 없어요</span><span className="meta">라이브러리에서 씬을 넣어요</span></div>;
  return (
    <div className="dock-list">
      {cuts.map((cut, index) => {
        const src = thumb(cut);
        return (
          <button key={cut.id} type="button" className={`cut-row${cut.id === selected ? ' on' : ''}${markClass(`cut:${cut.id}`, marks)}`} aria-pressed={cut.id === selected} onClick={() => onSelect(cut)}>
            <span className="idx">{String(index + 1).padStart(2, '0')}</span>
            {src ? <img className="cut-thumb" src={src} alt="" /> : <span className="cut-thumb thumb-blank"><VideoIcon /></span>}
            <span className="stack g1 cut-text">
              <span className="ell cut-name">{label(cut)}</span>
              <span className="meta ell">{lengthLabel((cut.seq_out - cut.seq_in) / fps)}<span className="sep" aria-hidden="true" />{layoutLabel(cut)} {cut.motion.pos[0].toFixed(2)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Group({ head, children }: { head: ReactNode; children: ReactNode }) {
  return <div className="chg-group"><div className="chg-head">{head}</div>{children}</div>;
}

type ChangesProps = { doc: EditDoc; agent: AgentDraft; label: (cut: Cut) => string; onCut: (cut: Cut) => void; onCue: (lang: string, id: string) => void };

function ChangeList({ doc, agent, label, onCut, onCue }: ChangesProps) {
  const cuts = doc.cuts.filter((cut) => agent.added.has(`cut:${cut.id}`));
  const cues = Object.entries(cuesOf(doc)).map(([lang, list]) => [lang, list.filter((cue) => agent.added.has(`text:${cue.id}`))] as const).filter(([, list]) => list.length);
  const clips = doc.audio.clips.filter((clip) => agent.added.has(`clip:${clip.id}`));
  const fixedCuts = doc.cuts.filter((cut) => agent.fixed.has(`cut:${cut.id}`));
  const fixedCues = Object.entries(cuesOf(doc)).flatMap(([lang, list]) => list.filter((cue) => agent.fixed.has(`text:${cue.id}`)).map((cue) => ({ lang, cue })));
  return (
    <div className="dock-list">
      {cuts.length > 0 && <Group head={<>컷 {cuts.length}<span className="sep" aria-hidden="true" />새로 넣음</>}>{cuts.map((cut) => <button key={cut.id} type="button" className="chg-item ell" onClick={() => onCut(cut)}>{label(cut)}</button>)}</Group>}
      {cues.map(([lang, list]) => <Group key={lang} head={<>자막 {lang} {list.length}</>}>{list.map((cue) => <button key={cue.id} type="button" className="chg-item ell" onClick={() => onCue(lang, cue.id)}>{cue.text}</button>)}</Group>)}
      {clips.length > 0 && <Group head={<>소리 {clips.length}</>}>{clips.map((clip) => <span key={clip.id} className="chg-item ell">{trackKind(doc, clip.track) === 'narration' ? '내레이션' : '음악'}</span>)}</Group>}
      {(fixedCuts.length > 0 || fixedCues.length > 0) && (
        <Group head={<>디렉터 고침 {fixedCuts.length + fixedCues.length}</>}>
          {fixedCuts.map((cut) => <button key={cut.id} type="button" className="chg-item fixed ell" onClick={() => onCut(cut)}>{label(cut)}</button>)}
          {fixedCues.map(({ lang, cue }) => <button key={cue.id} type="button" className="chg-item fixed ell" onClick={() => onCue(lang, cue.id)}>{cue.text}</button>)}
        </Group>
      )}
      {agent.fixCount > 0 && fixedCuts.length + fixedCues.length === 0 && <span className="meta chg-note">디렉터가 그 뒤 {agent.fixCount}번 고쳤어요</span>}
    </div>
  );
}

type Props = {
  tab: DockTab; onTab: (tab: DockTab) => void; doc: EditDoc; agent: AgentDraft | null; selected: string | null; marks: Marks;
  onCut: (cut: Cut) => void; onCue: (lang: string, id: string) => void; label: (cut: Cut) => string; thumb: (cut: Cut) => string | null;
  library: { scenes: Scene[] | null; views: Map<string, MediaViews>; used: Map<string, number>; text: string; onText: (text: string) => void; tags: string[]; picked: string | null; onTag: (tag: string | null) => void; showUsed: boolean; onShowUsed: (on: boolean) => void; onPlace: (scene: Scene) => void; canEdit: boolean };
};

export function Dock(p: Props) {
  const tabs: DockTab[] = p.agent ? ['cuts', 'changes', 'library'] : ['cuts', 'library'];
  const tab = tabs.includes(p.tab) ? p.tab : 'cuts';
  const radio = useRadioGroup(tabs, tab, p.onTab);
  const changes = p.agent ? p.agent.added.size + p.agent.fixed.size : 0;
  return (
    <aside className="panel dock" aria-label="컷과 라이브러리">
      <div className="dock-tabs">
        <span className="seg" role="radiogroup" aria-label="왼쪽 보기">
          <button type="button" className={tab === 'cuts' ? 'on' : undefined} {...radio('cuts')}>컷 <span className="n">{p.doc.cuts.length}</span></button>
          {p.agent && <button type="button" className={tab === 'changes' ? 'on' : undefined} {...radio('changes')}>바뀐 곳 <span className="n">{changes}</span></button>}
          <button type="button" className={tab === 'library' ? 'on' : undefined} {...radio('library')}>라이브러리</button>
        </span>
      </div>
      {tab === 'cuts' && <CutList doc={p.doc} selected={p.selected} onSelect={p.onCut} label={p.label} thumb={p.thumb} marks={p.marks} />}
      {tab === 'changes' && p.agent && <ChangeList doc={p.doc} agent={p.agent} label={p.label} onCut={p.onCut} onCue={p.onCue} />}
      {tab === 'library' && (
        <SceneDrawer scenes={p.library.scenes} views={p.library.views} used={p.library.used} text={p.library.text} onText={p.library.onText} tags={p.library.tags} picked={p.library.picked} onTag={p.library.onTag}
          showUsed={p.library.showUsed} onShowUsed={p.library.onShowUsed} fit={null} onClearFit={() => undefined} selected={null} onPick={() => undefined} onPlace={p.library.onPlace} canEdit={p.library.canEdit} />
      )}
    </aside>
  );
}
