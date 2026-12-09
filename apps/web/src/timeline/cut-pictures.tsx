import type { CutStrip } from './thumb-strip';

export type CutPicturesState = { shown: CutStrip | null; next: CutStrip | null; read: () => void };

export function CutPictures({ single, shown, next, read }: CutPicturesState & { single: string | null }) {
  const tiles = (strip: CutStrip, mark: 'data-tile' | 'data-next') => strip.tiles.map((tile) => (
    <img key={`${strip.layout}:${tile.index}`} {...{ [mark]: tile.index }} hidden={mark === 'data-next'} loading={mark === 'data-tile' ? 'lazy' : undefined} src={tile.url} alt="" draggable={false} style={{ left: tile.index * strip.frameW, width: strip.frameW }} onLoad={read} onError={read} />
  ));
  return (
    <>
      {single && <img loading="lazy" src={single} alt="" draggable={false} hidden={shown !== null} />}
      {[...(shown ? tiles(shown, 'data-tile') : []), ...(next ? tiles(next, 'data-next') : [])]}
    </>
  );
}
