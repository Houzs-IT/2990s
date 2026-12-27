import { useMemo } from 'react';
import { useFabricTrackings } from '../../../lib/products/fabric-queries';
import { useFabricColours, useFabricLibrary } from '../../../lib/queries';
import { fabricSeries } from './fabric-series';
import { loadingNote } from './loadingNote';

/** The fabrics of the Fabric Converter, by series. */
export function useFabrics() {
  const rows = useFabricTrackings();
  const library = useFabricLibrary();
  const colours = useFabricColours();
  const series = useMemo(() => fabricSeries(rows.data ?? [], library.data ?? [], colours.data ?? []), [rows.data, library.data, colours.data]);
  return { series, note: loadingNote(rows, library, colours) };
}
