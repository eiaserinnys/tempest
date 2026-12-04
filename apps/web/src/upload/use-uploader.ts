import { useEffect, useMemo, useState } from 'react';
import { indexedDbRecords, uploadApi, workerHash, xhrPutPart } from './browser';
import { Uploader, type UploadView } from './uploader';

export function useUploader() {
  const [items, setItems] = useState<UploadView[]>([]);
  const uploader = useMemo(() => {
    let frame = 0;
    const instance: Uploader = new Uploader({ api: uploadApi, records: indexedDbRecords(), putPart: xhrPutPart, hash: workerHash }, () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; setItems(instance.items()); });
    });
    return instance;
  }, []);
  useEffect(() => {
    const tick = setInterval(() => setItems(uploader.items()), 1000);
    return () => clearInterval(tick);
  }, [uploader]);
  return { uploader, items };
}
