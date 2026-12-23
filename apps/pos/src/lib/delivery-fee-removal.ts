// ----------------------------------------------------------------------------
// "Remove delivery fee" at the handover (Vivian 2026-12-23).
//
// The fee is all or nothing: the salesperson charges what the system worked out,
// or removes it. A removed fee is still booked as delivery (service revenue) and
// the same amount comes off the products, so the customer pays the product price
// only and the salesperson, not the company, carries the delivery:
//
//   product 3,780, fee 250     customer pays   product sales   service
//   charged                    4,030           3,780           250
//   removed                    3,780           3,530           250
//
// The money travels as per-line `discountCenti`, the channel a campaign voucher
// already uses (voucher-apply.ts). Commission and the sales targets read each
// line's total after discount, so they follow without a rule of their own.
//
// Only the fee the SYSTEM works out can be removed (base, special Model,
// cross-category, or the linked second order's reduced rate). The additional
// fee is typed by the salesperson: not wanted means left blank.
//
// Unlike a voucher, a sofa takes its full share here. Houzs now spreads a
// build's discount over its module rows (their `distributeBuildDiscount`), so
// the lead-module cap voucher-apply.ts still applies is not needed.
// ----------------------------------------------------------------------------
import { splitVoucherAcrossLines } from '@2990s/shared/voucher-split';

export interface RemovalCartLine {
  key: string;
  /** qty × unit price in sen, before any discount. */
  lineTotalCenti: number;
}

export interface DeliveryFeeRemoval {
  /** Whole MYR taken off the products. 0 = the fee is charged. */
  removedRM: number;
  /** Per cart line, the sen for discountCenti: the voucher's share plus this one. */
  discountByLineKey: Record<string, number>;
}

/** The part of the fee a salesperson may remove, whole MYR. */
export const removableDeliveryFee = (fee: { base: number; crossCategory: number }): number =>
  Math.max(0, fee.base) + Math.max(0, fee.crossCategory);

/** Split the fee over the products in proportion to what each still costs after
 *  the voucher. Null when the products are not worth the fee. */
export const planDeliveryFeeRemoval = (
  feeRM: number,
  lines: RemovalCartLine[],
  voucherByLineKey: Record<string, number> = {},
): DeliveryFeeRemoval | null => {
  const feeCenti = Math.round(feeRM * 100);
  if (!(feeCenti > 0)) return null;
  const split = splitVoucherAcrossLines(
    lines.map((l) => ({ key: l.key, lineTotalCenti: l.lineTotalCenti - (voucherByLineKey[l.key] ?? 0) })),
    feeCenti,
  );
  if (split.appliedCenti !== feeCenti) return null;
  const discountByLineKey: Record<string, number> = { ...voucherByLineKey };
  for (const s of split.shares) {
    if (s.discountCenti > 0) discountByLineKey[s.key] = (discountByLineKey[s.key] ?? 0) + s.discountCenti;
  }
  return { removedRM: feeRM, discountByLineKey };
};

/** The order note that records the removal and who did it. */
export const deliveryFeeRemovalNote = (removedRM: number, by: string | null | undefined): string =>
  `Delivery fee RM ${removedRM.toLocaleString('en-MY')} removed at POS${by?.trim() ? ` by ${by.trim()}` : ''}. Discounted from products.`;
