import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  X,
  UserRound,
  Plus,
  Minus,
  Trash2,
  BookmarkPlus,
  ArrowRight,
  ShoppingBag,
  Check,
  Pencil,
  Gift,
  Undo2,
} from 'lucide-react';
import { campaignsCoveringLine } from '@2990s/shared';
import { useCart, accessoryOfKey, cartItemCount, cartSubtotal, cartSummary, isStandaloneAccessory, type CartLine } from '../state/cart';
import { useCatalog, useActiveFreeItemCampaigns, useSofaCombos, sizeIdToMfgCode, type CatalogProduct, type MfgCatalogRow, type FreeItemCampaignRow } from '../lib/queries';
import { cartLineTitle, useMfgCatalogIndex } from '../lib/cart-display';
import { useSaveQuote, useUpdateQuote } from '../lib/quotes';
import { useFreePwpCodes } from '../lib/products/pwp-queries';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { CountryPhoneInput } from './CountryPhoneInput';
import { photoAt } from './ProductPhoto';
import styles from './CustomerOrderSheet.module.css';

interface Props {
  open: boolean;
  onClose: () => void;
}

const productInitial = (name: string): string =>
  name?.trim()?.charAt(0)?.toUpperCase() ?? '?';

const fmtMYR = (n: number): string =>
  n.toLocaleString('en-MY', { maximumFractionDigits: 0 });

export const CustomerOrderSheet = ({ open, onClose }: Props) => {
  const isPhone = useMediaQuery('(max-width: 767px)');
  const sheetRef = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const lines = useCart((s) => s.lines);
  const remove = useCart((s) => s.remove);
  const setQty = useCart((s) => s.setQty);
  const clear = useCart((s) => s.clear);
  const sourceQuoteId = useCart((s) => s.sourceQuoteId);
  const itemCount = cartItemCount(lines);
  const subtotal = cartSubtotal(lines);

  const catalog = useCatalog();
  const productsById = useMemo<Map<string, CatalogProduct>>(() => {
    const m = new Map<string, CatalogProduct>();
    for (const p of catalog.data ?? []) m.set(p.id, p);
    return m;
  }, [catalog.data]);
  const mfgById = useMfgCatalogIndex();

  const makeFree = useCart((s) => s.makeFree);
  const revertFreeItem = useCart((s) => s.revertFreeItem);

  const { data: activeCampaigns = [] } = useActiveFreeItemCampaigns();
  const { data: sofaCombos = [] } = useSofaCombos();
  const comboModulesById = useMemo(
    () => new Map(sofaCombos.map((cb) => [cb.id, cb.modules])),
    [sofaCombos],
  );

  const saveQuote = useSaveQuote();
  const updateQuote = useUpdateQuote();
  const freePwp = useFreePwpCodes();

  // Abandon — free the cart's RESERVED PWP codes, then clear. Quote-save /
  // order-place KEEP / consume them, so they don't use this path.
  const clearAndFreePwp = () => {
    for (const l of lines) freePwp.mutate(l.key);
    clear();
  };
  const [savingQuote, setSavingQuote] = useState(false);
  const [quoteName, setQuoteName] = useState('');
  const [quotePhone, setQuotePhone] = useState('');
  const [savedConfirm, setSavedConfirm] = useState(false);
  const [savedAsUpdate, setSavedAsUpdate] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  // Esc closes the sheet. Body scroll locks while open so the catalog
  // behind doesn't scroll when the user swipes inside the sheet.
  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => Array.from(sheetRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)') ?? []).filter((element) => element.getClientRects().length > 0);
    focusable()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') {
        const controls = focusable();
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
      previousFocus?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const submitSaveQuote = async () => {
    if (!quoteName.trim()) {
      setSaveErr('Customer name is required');
      return;
    }
    setSaveErr(null);
    try {
      await saveQuote.mutateAsync({
        customerName: quoteName.trim(),
        customerPhone: quotePhone.trim() || undefined,
        cart: lines,
        subtotal,
        total: subtotal,
      });
      clear();
      setSavingQuote(false);
      setQuoteName('');
      setQuotePhone('');
      setSavedAsUpdate(false);
      setSavedConfirm(true);
      setTimeout(() => setSavedConfirm(false), 2400);
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : 'Failed to save quote');
    }
  };

  // Save the current cart back into the loaded quote, then clear (the draft is
  // parked). "Continue add on" is the keep-cart-and-shop-more path instead.
  const handleUpdateQuote = async () => {
    if (!sourceQuoteId) return;
    setSaveErr(null);
    try {
      await updateQuote.mutateAsync({ id: sourceQuoteId, cart: lines, subtotal, total: subtotal });
      clear();
      setSavedAsUpdate(true);
      setSavedConfirm(true);
      setTimeout(() => setSavedConfirm(false), 2400);
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : 'Failed to update quote');
    }
  };

  const goToHandover = () => {
    onClose();
    navigate('/handover');
  };

  return (
    <div
      className={styles.backdrop}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Customer order"
    >
      <aside ref={sheetRef} className={styles.sheet} onClick={(e) => e.stopPropagation()}>
        <header className={styles.head}>
          <div className={styles.titleRow}>
            <span className={styles.title}>Customer order</span>
            <span className={styles.count}>
              {itemCount} {itemCount === 1 ? 'piece' : 'pieces'}
            </span>
            <button
              type="button"
              className={styles.close}
              onClick={onClose}
              aria-label="Close"
            >
              <X size={16} strokeWidth={1.75} />
            </button>
          </div>
          <div className={styles.customer}>
            <UserRound size={14} strokeWidth={1.75} />
            <span className={styles.customerWalkin}>
              Walk-in customer · details captured at handover
            </span>
          </div>
        </header>

        {savedConfirm && (
          <div className={styles.savedBanner}>
            <Check size={16} strokeWidth={1.75} />
            {savedAsUpdate ? 'Quote updated.' : 'Quote saved.'} Open <Link to="/quotes" onClick={onClose}>Saved quotes</Link> to load it later.
          </div>
        )}

        <div className={styles.body}>
          {lines.length === 0 ? (
            <div className={styles.empty}>
              <ShoppingBag size={36} strokeWidth={1.5} />
              <h5 className={styles.emptyTitle}>Cart is empty</h5>
              <p className={styles.emptyHint}>
                Tap any piece on the catalog to add it. Same price, every time.
              </p>
            </div>
          ) : (
            lines.map((line) => (
              <CartItem
                key={line.key}
                line={line}
                isPhone={isPhone}
                product={productsById.get(line.config.productId)}
                mfgRow={mfgById.get(line.config.productId)}
                activeCampaigns={activeCampaigns}
                comboModulesById={comboModulesById}
                onMakeFree={makeFree}
                onRevertFree={revertFreeItem}
                onRemove={() => remove(line.key)}
                onDec={() => setQty(line.key, line.qty - 1)}
                onInc={() => setQty(line.key, line.qty + 1)}
                onEdit={
                  line.config.kind !== 'flat' || isStandaloneAccessory(line.config)
                    ? () => { onClose(); navigate(`/configure/${line.config.productId}?edit=${line.key}`); }
                    : undefined
                }
              />
            ))
          )}
        {savingQuote && (
          <section className={styles.quotePanel}>
            <h3 className={styles.quotePanelTitle}>
              <BookmarkPlus size={14} strokeWidth={1.75} />
              Save as quote
            </h3>
            <p className={styles.quotePanelHint}>
              Saves the cart so a colleague (or you later) can load it back.
            </p>
            <div className={styles.quoteFields}>
              <label className={styles.quoteField}>
                <span>Customer name *</span>
                <input
                  type="text"
                  value={quoteName}
                  onChange={(e) => setQuoteName(e.target.value)}
                  autoFocus
                />
              </label>
              <label className={styles.quoteField}>
                <span>Phone (optional)</span>
                <CountryPhoneInput value={quotePhone} onChange={setQuotePhone} />
              </label>
            </div>
            {saveErr && <p className={styles.quoteErr}>{saveErr}</p>}
            <div className={styles.quoteActions}>
              <button
                type="button"
                className={styles.ghost}
                onClick={() => { setSavingQuote(false); setSaveErr(null); }}
                disabled={saveQuote.isPending}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.primary}
                onClick={submitSaveQuote}
                disabled={saveQuote.isPending || !quoteName.trim()}
              >
                {saveQuote.isPending ? 'Saving…' : 'Save quote'}
              </button>
            </div>
          </section>
        )}
        </div>

        {lines.length > 0 && (
          <div className={styles.foot}>
            <div className={styles.line}>
              <span>Subtotal</span>
              <span>RM{fmtMYR(subtotal)}.00</span>
            </div>
            <div className={styles.line}>
              <span>Delivery</span>
              <span>Set at handover</span>
            </div>
            <div className={`${styles.line} ${styles.lineTotal}`}>
              <span>Total</span>
              <span className={styles.totalNum}>
                <sup>RM</sup>{fmtMYR(subtotal)}
              </span>
            </div>
            {saveErr && !savingQuote && <p className={styles.quoteErr}>{saveErr}</p>}
            <div className={styles.cta}>
              <button type="button" className={styles.ghost} onClick={clearAndFreePwp}>
                <Trash2 size={14} strokeWidth={1.75} />
                Clear
              </button>
              {!savingQuote && (
                sourceQuoteId ? (
                  <button
                    type="button"
                    className={styles.ghost}
                    onClick={handleUpdateQuote}
                    disabled={updateQuote.isPending}
                  >
                    <BookmarkPlus size={14} strokeWidth={1.75} />
                    {updateQuote.isPending ? 'Updating…' : 'Update Quote'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.ghost}
                    onClick={() => setSavingQuote(true)}
                  >
                    <BookmarkPlus size={14} strokeWidth={1.75} />
                    Save Quote
                  </button>
                )
              )}
              <button
                type="button"
                className={styles.primary}
                onClick={goToHandover}
              >
                Convert to Sales Order
                <ArrowRight size={16} strokeWidth={1.75} />
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};

const FOLLOWS_SOFA = 'Follows the sofa — change it in the sofa’s Custom build';

interface CartItemProps {
  line: CartLine;
  isPhone: boolean;
  product: CatalogProduct | undefined;
  /** mfg catalog row for mfg- product ids — Model photo + clean title source. */
  mfgRow: MfgCatalogRow | undefined;
  activeCampaigns: FreeItemCampaignRow[];
  comboModulesById: Map<string, string[][]>;
  onMakeFree: (key: string, campaign: { id: string; name: string; maxFreeQty: number }) => void;
  onRevertFree: (key: string) => void;
  onRemove: () => void;
  onDec: () => void;
  onInc: () => void;
  /** Re-open the configurator pre-filled to edit this line. Omitted for flat
   *  products (no options to change). */
  onEdit?: () => void;
}

const CartItem = ({ line, isPhone, product, mfgRow, activeCampaigns, comboModulesById, onMakeFree, onRevertFree, onRemove, onDec, onInc, onEdit }: CartItemProps) => {
  const photo = mfgRow?.photoUrl ?? product?.thumb_key ?? product?.img_key ?? null;
  const title = cartLineTitle(line.config, mfgRow);
  const lineTotal = line.qty * line.config.total;

  // Resolve free-item eligibility — mirrors CartContents.tsx Line exactly.
  const cfgAny = line.config as {
    freeItemCampaignId?: string | null;
    freeItemCampaign?: string | null;
    pwp?: boolean;
    isFreeGift?: boolean;
    sizeId?: string;
    cells?: Array<{ moduleId?: string }>;
  };
  const alreadyFree = Boolean(cfgAny.freeItemCampaignId);
  // A cushion or an arm follows its sofa: locked here as on the Cart page. Its × took it
  // off the sofa, and + and − did nothing (owner 2026-12-27).
  const ofSofa = Boolean(accessoryOfKey(line.config));
  const blocked = Boolean(cfgAny.pwp) || Boolean(cfgAny.isFreeGift) || ofSofa;
  // mfgRow carries camelCase: modelId + category (uppercase enum e.g. 'SOFA').
  const covering = (blocked || alreadyFree) ? [] : campaignsCoveringLine(
    {
      category: String(mfgRow?.category ?? ''),
      modelId: mfgRow?.modelId ?? null,
      sizeCode: sizeIdToMfgCode(cfgAny.sizeId),
      builtModuleIds: (cfgAny.cells ?? []).map((c) => String(c?.moduleId ?? '')).filter(Boolean),
    },
    activeCampaigns,
    comboModulesById,
  );
  const singleCampaign = covering.length === 1 ? covering[0]! : null;

  // Qty + is locked when the line is PWP, an auto free-gift, OR made free via a campaign.
  const qtyLocked =
    ('pwp' in line.config && line.config.pwp === true) ||
    ('isFreeGift' in line.config && line.config.isFreeGift === true) ||
    alreadyFree ||
    ofSofa;
  const summary = cartSummary(line.config);
  const gift = 'isFreeGift' in line.config && line.config.isFreeGift ? line.config.freeGiftCampaign || 'Free gift' : null;

  // On a phone the quantity is in one row with the pencil, the × and the price, and
  // "make free" is beside the name.
  const qty = (
    <div className={styles.itemQty}>
      <button type="button" onClick={onDec} disabled={ofSofa} title={ofSofa ? FOLLOWS_SOFA : undefined} aria-label="Decrease">
        <Minus size={12} strokeWidth={2} />
      </button>
      <span>{line.qty}</span>
      <button
        type="button"
        onClick={onInc}
        disabled={qtyLocked}
        title={ofSofa ? FOLLOWS_SOFA
          : 'pwp' in line.config && line.config.pwp === true
            ? 'PWP — one unit per code'
            : 'isFreeGift' in line.config && line.config.isFreeGift === true
              ? 'Free gift — quantity follows the qualifying item'
              : alreadyFree
                ? 'Free item — quantity locked'
                : undefined
        }
        aria-label="Increase"
      >
        <Plus size={12} strokeWidth={2} />
      </button>
    </div>
  );
  const makeFree = alreadyFree ? (
    <button
      type="button"
      className={styles.itemMakeFree}
      aria-label="Remove free gift"
      title="Revert to normal price"
      onClick={() => onRevertFree(line.key)}
    >
      <Undo2 size={14} strokeWidth={1.75} />
    </button>
  ) : singleCampaign ? (
    <button
      type="button"
      className={styles.itemMakeFree}
      aria-label="Make free gift"
      title={`Make free · ${singleCampaign.name}`}
      onClick={() => onMakeFree(line.key, { id: singleCampaign.id, name: singleCampaign.name, maxFreeQty: singleCampaign.maxFreeQty })}
    >
      <Gift size={14} strokeWidth={1.75} />
    </button>
  ) : covering.length > 1 ? (
    <select
      aria-label="Make free under campaign"
      defaultValue=""
      onChange={(e) => {
        const c = covering.find((x) => x.id === e.target.value);
        if (c) onMakeFree(line.key, { id: c.id, name: c.name, maxFreeQty: c.maxFreeQty });
      }}
      className={styles.makeFreeSelect}
    >
      <option value="" disabled>Make free…</option>
      {covering.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  ) : null;

  return (
    <div className={styles.item}>
      <div
        className={styles.itemPhoto}
        style={photo ? { backgroundImage: `url(${photoAt(640, photo)})` } : undefined}
        aria-hidden="true"
      >
        {!photo && productInitial(title)}
      </div>
      <div className={styles.itemMain}>
        <div className={styles.itemNameRow}>
          <span className={styles.itemName}>{title}</span>
        </div>
        <div className={styles.itemDetail}>{summary}</div>
        {'pwp' in line.config && line.config.pwp && (
          <div className={styles.itemDetail}>
            PWP price{'pwpTriggerLabel' in line.config && line.config.pwpTriggerLabel ? ` · from ${line.config.pwpTriggerLabel}` : ''}
          </div>
        )}
        {/* A gift with no campaign name would say "Free gift" twice. */}
        {gift && !(isPhone && gift === summary) && <div className={styles.itemDetail}>{gift}</div>}
        {alreadyFree && (
          <div className={styles.itemFreeLabel}>
            FREE{cfgAny.freeItemCampaign ? ` · ${cfgAny.freeItemCampaign}` : ''}
          </div>
        )}
        {isPhone ? makeFree : qty}
      </div>
      <div className={styles.itemRight}>
        {isPhone && qty}
        <div className={styles.itemActions}>
          {onEdit && (
            <button
              type="button"
              className={styles.itemEdit}
              onClick={onEdit}
              aria-label="Edit"
            >
              <Pencil size={14} strokeWidth={1.75} />
            </button>
          )}
          {!isPhone && makeFree}
          {!ofSofa && (
            <button
              type="button"
              className={styles.itemRemove}
              onClick={onRemove}
              aria-label="Remove"
            >
              <X size={14} strokeWidth={1.75} />
            </button>
          )}
        </div>
        <span className={styles.itemPrice}>
          <sup>RM</sup>{fmtMYR(lineTotal)}
        </span>
      </div>
    </div>
  );
};
