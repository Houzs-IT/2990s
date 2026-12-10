/** Where an order opens from the Commission report: the POS's own order page.
 *  The ERP copy of the report keeps its own version of this file, which opens
 *  the order in the ERP. */
export const commissionOrderHref = (docNo: string): string =>
  `/print/sales-order/${encodeURIComponent(docNo)}`;
