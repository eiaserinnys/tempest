import { useSyncExternalStore } from 'react';

const STACKED = '(max-width: 1024px)';

const subscribe = (changed: () => void) => {
  const query = matchMedia(STACKED);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

export const useStacked = () => useSyncExternalStore(subscribe, () => matchMedia(STACKED).matches);
