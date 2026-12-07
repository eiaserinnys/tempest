import type { ReactNode } from 'react';

function Icon({ large, children }: { large?: boolean; children: ReactNode }) {
  return <svg className={large ? 'i lg' : 'i'} viewBox="0 0 24 24" aria-hidden="true">{children}</svg>;
}

type Props = { large?: boolean };
export const PlusIcon = (p: Props) => <Icon {...p}><path d="M12 5v14M5 12h14" /></Icon>;
export const ChevronIcon = (p: Props) => <Icon {...p}><path d="m6 9 6 6 6-6" /></Icon>;
export const SearchIcon = (p: Props) => <Icon {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Icon>;
export const FolderIcon = (p: Props) => <Icon {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></Icon>;
export const FolderUpIcon = (p: Props) => <Icon {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M12 16v-5" /><path d="m9.5 13 2.5-2.5 2.5 2.5" /></Icon>;
export const SpinIcon = () => <svg className="i spin" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 1-9 9" /></svg>;
export const UploadIcon = (p: Props) => <Icon {...p}><path d="M12 15V4" /><path d="m7 9 5-5 5 5" /><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></Icon>;
export const VideoIcon = (p: Props) => <Icon {...p}><rect x="3" y="5" width="13" height="14" rx="2" /><path d="m16 10 5-3v10l-5-3" /></Icon>;
export const PauseIcon = (p: Props) => <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="M10 9v6M14 9v6" /></Icon>;
export const PlayIcon = (p: Props) => <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="m10 8.5 5 3.5-5 3.5z" /></Icon>;
export const RetryIcon = (p: Props) => <Icon {...p}><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4.5h4.5" /></Icon>;
export const CloseIcon = (p: Props) => <Icon {...p}><path d="M6 6l12 12M18 6 6 18" /></Icon>;
export const CheckIcon = (p: Props) => <Icon {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></Icon>;
export const PencilIcon = (p: Props) => <Icon {...p}><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></Icon>;
export const WarnIcon = (p: Props) => <Icon {...p}><path d="M12 4 2.8 19.5h18.4z" /><path d="M12 10v4.5" /><path d="M12 17.2v.3" /></Icon>;
export const InfoIcon = (p: Props) => <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5" /><path d="M12 7.8v.3" /></Icon>;
export const GridIcon = (p: Props) => <Icon {...p}><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></Icon>;
export const RowsIcon = (p: Props) => <Icon {...p}><rect x="4" y="5" width="16" height="5" rx="1.5" /><rect x="4" y="14" width="16" height="5" rx="1.5" /></Icon>;
export const BackIcon = (p: Props) => <Icon {...p}><path d="m15 6-6 6 6 6" /></Icon>;
export const NextIcon = (p: Props) => <Icon {...p}><path d="m9 6 6 6-6 6" /></Icon>;
export const PlayGlyph = (p: Props) => <Icon {...p}><path d="M8 5.5v13l10.5-6.5z" /></Icon>;
export const PauseGlyph = (p: Props) => <Icon {...p}><path d="M8 5.5v13M16 5.5v13" /></Icon>;
export const SkipBackIcon = (p: Props) => <Icon {...p}><path d="M6 6v12" /><path d="M18 6 9 12l9 6z" /></Icon>;
export const SkipNextIcon = (p: Props) => <Icon {...p}><path d="M18 6v12" /><path d="m6 6 9 6-9 6z" /></Icon>;
export const FullscreenIcon = (p: Props) => <Icon {...p}><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></Icon>;
export const ExitFullscreenIcon = (p: Props) => <Icon {...p}><path d="M4 9h5V4M15 4v5h5M20 15h-5v5M9 20v-5H4" /></Icon>;
export const SplitIcon = (p: Props) => <Icon {...p}><path d="M12 4v16" /><path d="m8 9-3 3 3 3M16 9l3 3-3 3" /></Icon>;
export const MergeIcon = (p: Props) => <Icon {...p}><path d="M4 12h6M14 12h6" /><path d="m7 9 3 3-3 3M17 9l-3 3 3 3" /></Icon>;
export const UndoIcon = (p: Props) => <Icon {...p}><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></Icon>;
export const RedoIcon = (p: Props) => <Icon {...p}><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></Icon>;
export const MusicIcon = (p: Props) => <Icon {...p}><path d="M9 18V6l11-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></Icon>;
export const MoreIcon = (p: Props) => <Icon {...p}><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></Icon>;
export const TrashIcon = (p: Props) => <Icon {...p}><path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13" /></Icon>;
export const TextIcon = (p: Props) => <Icon {...p}><path d="M5 6h14M12 6v13" /></Icon>;
export const LockIcon = (p: Props) => <Icon {...p}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></Icon>;
export const SparkIcon = (p: Props) => <Icon {...p}><path d="M12 4v4M12 16v4M4 12h4M16 12h4M7 7l2 2M15 15l2 2M17 7l-2 2M9 15l-2 2" /></Icon>;
export const TagIcon = (p: Props) => <Icon {...p}><path d="M4 4h7l9 9-7 7-9-9z" /><circle cx="8.5" cy="8.5" r="1.2" /></Icon>;
export const DownloadIcon = (p: Props) => <Icon {...p}><path d="M12 4v11" /><path d="m7 10 5 5 5-5" /><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></Icon>;
export const FileIcon = (p: Props) => <Icon {...p}><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M8 16V8h3a2.5 2.5 0 0 1 0 5H8" /><path d="M14.5 16v-5" /><path d="M14.5 12.5a2 2 0 0 1 2-1.5" /></Icon>;
export const SequenceIcon = (p: Props) => <Icon {...p}><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 10h18" /><path d="m7 5 3 5" /><path d="m13 5 3 5" /></Icon>;
export const MinusIcon = (p: Props) => <Icon {...p}><path d="M5 12h14" /></Icon>;
export const FitIcon = (p: Props) => <Icon {...p}><path d="M4 6v12M20 6v12" /><path d="M8 12h8" /><path d="m11 9-3 3 3 3M13 9l3 3-3 3" /></Icon>;
