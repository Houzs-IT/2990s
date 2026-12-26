import { PhoneHeader } from '../../phone/PhoneHeader';
import { FabricTiers } from './FabricTiers';
import { ListNote, Page, ViewOnly, useBack, type PhonePageProps } from './parts';
import { useFabrics } from './useFabrics';

/** One series, colour by colour. */
export function FabricColours({ series: id, readonly }: { series: string } & PhonePageProps) {
  const { series, note } = useFabrics();
  const back = useBack('/products/fabrics');
  const at = series.find((s) => s.id === id);
  return (
    <>
      <PhoneHeader title={at?.label ?? 'Fabrics'} back={back} backLabel="Back to the series">{readonly && <ViewOnly />}</PhoneHeader>
      <Page>
        {note ?? (at ? <FabricTiers fabrics={at.fabrics} all readonly={readonly} /> : <ListNote>There is no such series any more.</ListNote>)}
      </Page>
    </>
  );
}
