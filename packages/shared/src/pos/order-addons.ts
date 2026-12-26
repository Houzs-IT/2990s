// How an order add-on is charged (taking away an old mattress, carrying up the stairs), for
// Products › Special Add-ons on a phone and the AI Connector.

export interface OrderAddonCharge {
  /** By the piece, by the floor for each piece carried, or once an order. */
  kind: 'qty' | 'floors_items' | 'flat';
  price: number;
  perFloorItem: number | null;
}

/** In whole RM. By the floor it is kept in a place of its own. */
export const orderAddonAmount = (a: OrderAddonCharge): number => (a.kind === 'floors_items' ? a.perFloorItem ?? 0 : a.price);

/** What is saved for how it is charged. Once per order has no unit, as on the tablet:
 *  "RM 89 per pillow" would be charged once all the same. */
export const orderAddonCharge = (kind: OrderAddonCharge['kind'], amount: number): OrderAddonCharge & { unit?: null } => ({
  kind,
  ...(kind === 'floors_items' ? { price: 0, perFloorItem: amount } : { price: amount, perFloorItem: null }),
  ...(kind === 'flat' ? { unit: null } : {}),
});
