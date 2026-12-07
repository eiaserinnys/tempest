import type { ProjectKind } from './api';

export type KindInfo = { label: string; frame: string; rate: string | null; color: string; vertical: boolean };

export const KINDS: Record<ProjectKind, KindInfo> = {
  trailer: { label: '트레일러', frame: '2560×1440', rate: '59.94', color: 'var(--accent)', vertical: false },
  promo_fhd: { label: 'X 홍보', frame: '1920×1080', rate: null, color: 'var(--info)', vertical: false },
  eb_shorts: { label: '게임 숏츠', frame: '1080×1920', rate: '59.94', color: 'var(--ok)', vertical: true },
  ssy_shorts: { label: '서소영 숏츠', frame: '1080×1920', rate: '25', color: 'var(--agent)', vertical: true },
};

export const KIND_ORDER = Object.keys(KINDS) as ProjectKind[];
