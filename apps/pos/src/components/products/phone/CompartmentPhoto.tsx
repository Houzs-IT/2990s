import { useState } from 'react';
import { useDeleteSofaCompartmentPhoto, useMaintenanceConfig, useUploadSofaCompartmentPhoto } from '../../../lib/products/mfg-products-queries';
import { SOFA_COMPARTMENT_API_PREFIX } from '../../../lib/products/product-photos';
import { preparePhoto } from '../../../lib/marketing-api';
import { serverWords } from '../../../lib/server-words';
import { AskWindow } from './EditWindow';
import { ModulePicture } from './parts';
import styles from './CompartmentPhoto.module.css';

/** What Houzs takes. A photo straight off a phone is larger. */
const MOST = 2 * 1024 * 1024;
const lighter = async (file: File): Promise<File> => {
  const { dataB64, contentType } = await preparePhoto(file);
  return new File([Uint8Array.from(atob(dataB64), (c) => c.charCodeAt(0))], 'photo.jpg', { type: contentType });
};

/** The picture of a compartment: its drawing, or a photo sent in its place. It is saved at once. */
export function CompartmentPhoto({ code, readonly, change }: { code: string; readonly: boolean; change: (send: () => Promise<unknown>) => Promise<void> }) {
  const upload = useUploadSofaCompartmentPhoto();
  const remove = useDeleteSofaCompartmentPhoto();
  const key = useMaintenanceConfig('master').data?.data?.sofaCompartmentMeta?.[code]?.imageKey;
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async (file: File) => {
    setBusy(true);
    setProblem(null);
    try {
      const ready = file.size > MOST ? await lighter(file) : file;
      await change(() => upload.mutateAsync({ code, file: ready }));
    } catch (error) { setProblem(serverWords(error)); }
    setBusy(false);
  };
  return (
    <div className={styles.photo}>
      <ModulePicture code={code} />
      {!readonly && (
        <label data-busy={busy ? '' : undefined}>
          {busy ? 'Sending…' : 'Change photo'}
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy}
            onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void send(file); }} />
        </label>
      )}
      {!readonly && key?.startsWith(SOFA_COMPARTMENT_API_PREFIX) && <button type="button" disabled={busy} onClick={() => setAsking(true)}>Remove photo</button>}
      {problem && <p role="alert">{problem}</p>}
      {asking && (
        <AskWindow title={`Remove the photo of ${code}?`} yes="Remove photo" onYes={() => change(() => remove.mutateAsync(code))} onClose={() => setAsking(false)}>
          <p>Its drawing is shown instead.</p>
        </AskWindow>
      )}
    </div>
  );
}
