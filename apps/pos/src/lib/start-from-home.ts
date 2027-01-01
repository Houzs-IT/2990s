// "Start from this layout" on the tablet: the answers that Choose layout itself works with, and the fabric
// as the picker there would have set it. What may be started is packages/shared/src/pos/start-from-home.ts.

import { useMemo } from 'react';
import { comboToEngine } from '@2990s/shared/pos/sofa-tier-charges';
import type { SofaToday, Start } from '@2990s/shared/pos/start-from-home';
import type { FabricSelection } from '../components/FabricColourPicker';
import { colourCardText, groupFabricSeries, type FabricSeriesName } from './fabric-series-groups';
import { useSofaCombos } from './products/sofa-combos-queries';
import { useFabricColours, useFabricLibrary, useSofaCustomizerData } from './queries';

/** null until everything is in. `failed`: some of it could not be read. */
export function useSofaToday(skuId: string | undefined): { today: SofaToday | null; failed: boolean } {
  const model = useSofaCustomizerData(skuId);
  // Not the one Choose layout prices with: that has no combos when they could not be read, and a sofa sold only
  // as a set would be said not to be sold.
  const combos = useSofaCombos({ baseModel: model.data?.modelCode, customerId: null }, { enabled: !!model.data });
  const fabrics = useFabricLibrary();
  const colours = useFabricColours();
  const today = useMemo(
    () => (model.data && combos.data && fabrics.data && colours.data ? { name: model.data.modelName, model: model.data, combos: combos.data.map(comboToEngine), fabrics: fabrics.data, colours: colours.data } : null),
    [model.data, combos.data, fabrics.data, colours.data],
  );
  return { today, failed: !today && (model.isError || model.data === null || combos.isError || fabrics.isError || colours.isError) };
}

/** The colour of a home as FabricColourPicker hands over one that is tapped. */
export function fabricOf(start: Start, { fabrics, colours }: SofaToday, names: FabricSeriesName[]): FabricSelection | null {
  const colour = start.ok ? start.colour : null;
  const fabric = fabrics.find((f) => f.id === colour?.fabricId);
  if (!colour || !fabric) return null;
  const { series, coloursBySeries } = groupFabricSeries([...fabrics], [...colours], names);
  return {
    fabricId: fabric.id, colourId: colour.colourId, colourLabel: colourCardText(colour), colourHex: colour.swatchHex,
    fabricLabel: series.find((s) => coloursBySeries.get(s.id)?.some((c) => c.colourId === colour.colourId))?.label ?? fabric.label,
    surcharge: fabric.defaultSurcharge, sofaTier: fabric.sofaTier, bedframeTier: fabric.bedframeTier,
  };
}
