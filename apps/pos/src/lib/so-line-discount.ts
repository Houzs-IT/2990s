import type { PrintableLine } from './so-doc';

/** The Discount column prints only when some line has a discount; an order
 *  without one keeps the plain layout. Shared by the page and the PDF. */
export const hasLineDiscount = (lines: PrintableLine[]): boolean =>
  lines.some((l) => l.discount > 0);
