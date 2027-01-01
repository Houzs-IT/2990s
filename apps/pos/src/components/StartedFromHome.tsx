// Choose layout, opened by "Start from this layout": once all that is sold today has been read, the sofa of
// the customer's home is handed over, to be put on the canvas. It shows nothing itself.

import { useEffect, useRef } from 'react';
import { colourCardText } from '@2990s/shared/pos/fabric-series-groups';
import { homeSofaText, startFrom, type KnownSofa, type Start } from '@2990s/shared/pos/start-from-home';
import { useFabricSeriesNames } from '../lib/fabric-series-queries';
import { fabricOf, useSofaToday } from '../lib/start-from-home';
import type { FabricSelection } from './FabricColourPicker';

/** `start` null: today's prices could not be read, so nobody knows. */
export interface LandedSofa { start: Start | null; fabric: FabricSelection | null; said: string }

export const StartedFromHome = ({ from, sku, onLand }: { from: KnownSofa; sku: string; onLand: (sofa: LandedSofa) => void }) => {
  const { today, failed } = useSofaToday(sku);
  const names = useFabricSeriesNames();
  const ready = failed || (today && !names.isLoading);
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    if (!today) return onLand({ start: null, fabric: null, said: `${homeSofaText(from)} could not be put on the canvas, because today’s prices could not be read. Lay it out here, or go back and try again.` });
    const start = startFrom(from, today);
    const fabric = fabricOf(start, today, names.data ?? []);
    // Its fabric as it is called today: what the canvas says beside it.
    const sofa = homeSofaText({ parts: from.parts, seatSize: from.seatSize, ...(start.ok && start.colour ? { colour: colourCardText(start.colour) } : {}) });
    onLand({
      start, fabric,
      said: start.ok ? [`From a customer’s home: ${sofa}.`, start.note && `${start.note} Choose a fabric.`, start.todo].filter(Boolean).join(' ') : `Not sold now. ${start.why}`,
    });
  }, [ready, today, names.data, from, onLand]);
  return null;
};
