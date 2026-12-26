// Where a Service SKU gets its price, for SKU Master on a phone (owner 2026-12-27): most are
// not priced there. null = here, such as storage charges.
import { ADDON_ID_TO_SERVICE_SKU, isDeliveryFeeServiceCode, SVC_ADDON, SVC_LIFT_CARRY } from '@2990s/shared';
import type { AdminAddonRow } from '../queries';
import type { MfgProductRow } from './mfg-products-queries';

export function pricedElsewhere(sku: Pick<MfgProductRow, 'code' | 'category'>, addons: readonly Pick<AdminAddonRow, 'id' | 'serviceSku'>[] | undefined): { name: string; address: string } | null {
  if (sku.category !== 'SERVICE') return null;
  const code = sku.code.trim().toUpperCase();
  if (isDeliveryFeeServiceCode(code)) return { name: 'Delivery fee', address: '/products/delivery' };
  // Each floor of the staircase carry has an SKU of its own; the add-on has the price per floor.
  const ofAddon = code === SVC_ADDON || code === SVC_LIFT_CARRY || code.startsWith(`${SVC_LIFT_CARRY}-F`)
    || (addons ?? []).some((a) => (a.serviceSku?.trim().toUpperCase() || ADDON_ID_TO_SERVICE_SKU[a.id]) === code);
  return ofAddon ? { name: 'Order Add-ons', address: '/products/specialAddons?list=order' } : null;
}
