'use client';

import { useMemo } from 'react';
import { PackagePlus, Search, SlidersHorizontal } from 'lucide-react';
import type { Category, Product } from '@/lib/types';
import { useCartStore } from '@/store/cart';
import { usePosSettingsStore } from '@/store/pos-settings';
import { nameToColor } from '@/lib/image-utils';
import TagBadge from './DietaryBadge';
import api from '@/lib/api';
import { useTranslations, useLocale } from 'use-intl';
import { parseDbTimestamp } from '@/lib/utils';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { resolveScannedProduct } from '@/lib/scale-barcode';
import { clampWeightPrecision, formatWeight, isWeighedProduct } from '@/lib/weight-input';

const CATEGORY_COLORS: Record<string, { bg: string; text: string; border: string; activeBg: string; activeText: string }> = {
  red: { bg: 'bg-red-50', text: 'text-red-700', border: 'border-red-200', activeBg: 'bg-red-500', activeText: 'text-white' },
  orange: { bg: 'bg-orange-50', text: 'text-orange-700', border: 'border-orange-200', activeBg: 'bg-orange-500', activeText: 'text-white' },
  amber: { bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200', activeBg: 'bg-amber-500', activeText: 'text-white' },
  yellow: { bg: 'bg-yellow-50', text: 'text-yellow-700', border: 'border-yellow-200', activeBg: 'bg-yellow-500', activeText: 'text-white' },
  lime: { bg: 'bg-lime-50', text: 'text-lime-700', border: 'border-lime-200', activeBg: 'bg-lime-500', activeText: 'text-white' },
  green: { bg: 'bg-green-50', text: 'text-green-700', border: 'border-green-200', activeBg: 'bg-green-500', activeText: 'text-white' },
  emerald: { bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200', activeBg: 'bg-emerald-500', activeText: 'text-white' },
  teal: { bg: 'bg-teal-50', text: 'text-teal-700', border: 'border-teal-200', activeBg: 'bg-teal-500', activeText: 'text-white' },
  cyan: { bg: 'bg-cyan-50', text: 'text-cyan-700', border: 'border-cyan-200', activeBg: 'bg-cyan-500', activeText: 'text-white' },
  sky: { bg: 'bg-sky-50', text: 'text-sky-700', border: 'border-sky-200', activeBg: 'bg-sky-500', activeText: 'text-white' },
  blue: { bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-200', activeBg: 'bg-blue-500', activeText: 'text-white' },
  indigo: { bg: 'bg-indigo-50', text: 'text-indigo-700', border: 'border-indigo-200', activeBg: 'bg-indigo-500', activeText: 'text-white' },
  violet: { bg: 'bg-violet-50', text: 'text-violet-700', border: 'border-violet-200', activeBg: 'bg-violet-500', activeText: 'text-white' },
  purple: { bg: 'bg-purple-50', text: 'text-purple-700', border: 'border-purple-200', activeBg: 'bg-purple-500', activeText: 'text-white' },
  fuchsia: { bg: 'bg-fuchsia-50', text: 'text-fuchsia-700', border: 'border-fuchsia-200', activeBg: 'bg-fuchsia-500', activeText: 'text-white' },
  pink: { bg: 'bg-pink-50', text: 'text-pink-700', border: 'border-pink-200', activeBg: 'bg-pink-500', activeText: 'text-white' },
  rose: { bg: 'bg-rose-50', text: 'text-rose-700', border: 'border-rose-200', activeBg: 'bg-rose-500', activeText: 'text-white' },
};

function getCategoryColorClasses(color: string | null | undefined) {
  if (!color) return null;
  return CATEGORY_COLORS[color.toLowerCase()] || null;
}

interface Props {
  categories: Category[];
  products: Product[];
  selectedCategory: string | null;
  setSelectedCategory: (id: string | null) => void;
  search: string;
  setSearch: (s: string) => void;
  currency: string;
  onProductClick: (product: Product) => void;
  sidebarOpen?: boolean;
  /** Permite al POS enfocar la búsqueda con Ctrl+F. */
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  /**
   * Purchases reuses this grid to pick what is being bought, where the
   * relevant figure is the cost and the running tally is the purchase's own
   * lines — not the sale price and not the POS cart. Left unset, everything
   * behaves exactly as the till always has.
   */
  priceField?: 'price' | 'cost';
  /** Counter badge per product; defaults to what the POS cart holds. */
  quantities?: Map<Product['id'], number>;
  /** Stock and combo badges warn a cashier off; a buyer is restocking. */
  showStockBadges?: boolean;
  /** Add-ons belong to a sale, never to a purchase. */
  showAddonHint?: boolean;
  /** Offered when a search or typed barcode matches nothing; left unset, no create option shows. */
  onCreateProduct?: (text: string) => void;
}

export default function ProductGrid({
  categories, products, selectedCategory, setSelectedCategory,
  search, setSearch, onProductClick, sidebarOpen = true, searchInputRef,
  priceField = 'price', quantities, showStockBadges = true, showAddonHint = true, onCreateProduct,
}: Props) {
  const cart = useCartStore();
  const { showProductImages } = usePosSettingsStore();
  const t = useTranslations('pos');
  const fmt = useFormatCurrency();
  const tProducts = useTranslations('products');
  const locale = useLocale();
  const unitLabel = (unit: string | undefined) =>
    tProducts(`saleUnit${String(unit).charAt(0).toUpperCase()}${String(unit).slice(1)}` as never);
  const cartQuantities = useMemo(() => {
    if (quantities) return quantities;
    const fromCart = new Map<Product['id'], number>();
    for (const item of cart.items) {
      fromCart.set(item.product.id, (fromCart.get(item.product.id) || 0) + item.quantity);
    }
    return fromCart;
  }, [cart.items, quantities]);

  const query = search.trim().toLowerCase();
  const filtered = products.filter((p) => {
    const matchCat = !selectedCategory || p.category_id === selectedCategory;
    const matchSearch = !query
      || p.name.toLowerCase().includes(query)
      || (!!p.barcode && p.barcode.includes(query))
      || (!!p.sku && p.sku.toLowerCase().includes(query));
    return matchCat && matchSearch;
  });

  return (
    <div data-testid="pos-product-grid" className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
      <div className="shrink-0 mb-3">
        <div className="relative mb-2">
          <Search size={18} className="absolute start-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              // Typed or pasted barcode, not just a scanner — a dedicated
              // action into this field works regardless of typing speed.
              const trimmed = search.trim();
              if (!trimmed) return;
              const match = resolveScannedProduct(trimmed, products);
              if (match) {
                // A scale barcode carries its own weight, which only the cart
                // can hold as-is; anywhere else the caller decides what a
                // scanned product means.
                if (match.scaleBarcode && priceField === 'price') cart.addItem(match.product, match.quantity);
                else onProductClick(match.product);
                setSearch('');
              } else if (onCreateProduct && filtered.length === 0) {
                onCreateProduct(trimmed);
              }
            }}
            placeholder={t('searchOrScan')}
            className="w-full h-12 ps-10 pe-16 bg-card border-2 border-border rounded-xl focus:border-brand outline-none transition-colors text-base"
          />
          {!search && (
            <kbd className="absolute end-2.5 top-1/2 -translate-y-1/2 hidden md:block text-[10px] font-medium text-muted-foreground bg-muted border border-border rounded px-1.5 py-0.5 pointer-events-none">
              Ctrl+F
            </kbd>
          )}
        </div>
        {/* Una sola fila desplazable: con muchas categorías, partirlas en
            renglones le quitaba alto a la grilla de productos. */}
        <div className="flex gap-2 overflow-x-auto pb-1">
          <button
            onClick={() => setSelectedCategory(null)}
            className={`shrink-0 px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
              !selectedCategory ? 'bg-brand text-white' : 'bg-card text-foreground border border-border hover:bg-muted'
            }`}
          >
            {t('allCategories')}
          </button>
          {categories.filter((cat) => cat.id != null).map((cat) => {
            const colorClasses = getCategoryColorClasses(cat.color);
            const isSelected = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`shrink-0 px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                  isSelected
                    ? colorClasses
                      ? `${colorClasses.activeBg} ${colorClasses.activeText}`
                      : 'bg-brand text-white'
                    : colorClasses
                      ? `${colorClasses.bg} ${colorClasses.text} border ${colorClasses.border} hover:opacity-80`
                      : 'bg-card text-foreground border border-border hover:bg-muted'
                }`}
              >
                {cat.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto pb-20 md:pb-0">
        {/* Una columna más desde `md`: en el escritorio caben, en el teléfono
            una quinta columna dejaría el nombre del producto ilegible. */}
        <div className={`grid gap-2.5 ${
          sidebarOpen
            ? 'grid-cols-4 md:grid-cols-5'
            : 'grid-cols-5 md:grid-cols-6'
        }`}>
          {filtered.map((product) => {
            const inCartQty = cartQuantities.get(product.id) || 0;
            

            return (
              <button
                key={product.id}
                data-testid="pos-product-card"
                type="button"
                onClick={() => onProductClick(product)}
                className="min-h-30 bg-card rounded-xl p-2 border border-border hover:border-brand/40 active:border-brand active:bg-muted/40 hover:shadow-md transition-all text-start relative cursor-pointer overflow-hidden touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {/* Un combo no tiene existencias propias: lo que se muestra es
                    para cuántos alcanzan sus componentes. */}
                {showStockBadges && product.is_combo && product.available_units !== null && product.available_units !== undefined && (
                  <span className={`absolute top-2 start-2 text-[10px] font-bold px-2 py-0.5 rounded-full z-10 shadow-sm border pointer-events-none ${
                    product.available_units <= 0
                      ? 'bg-red-100 text-red-700 border-red-200'
                      : product.available_units <= 3
                        ? 'bg-orange-100 text-orange-700 border-orange-200'
                        : 'bg-violet-100 text-violet-700 border-violet-200'
                  }`}>
                    {product.available_units <= 0 ? t('outOfStock') : `${tProducts('comboBadge')} · ${product.available_units}`}
                  </span>
                )}
                {showStockBadges && !!product.track_inventory && !product.is_combo && (
                  <>
                    {product.stock_quantity <= 0 ? (
                      <span className="absolute top-2 start-2 bg-red-100 text-red-700 text-[10px] font-bold px-2 py-0.5 rounded-full z-10 shadow-sm border border-red-200 pointer-events-none">
                        {t('outOfStock')}
                      </span>
                    ) : product.stock_quantity <= (product.low_stock_threshold || 0) ? (
                      <span className="absolute top-2 start-2 bg-orange-100 text-orange-700 text-[10px] font-bold px-2 py-0.5 rounded-full z-10 shadow-sm border border-orange-200 pointer-events-none">
                        {t('lowStock')}
                      </span>
                    ) : null}
                  </>
                )}
                {inCartQty > 0 && (
                  // El ancho es flexible porque un producto pesado muestra el
                  // peso con su unidad, no un contador de una cifra.
                  <span className="absolute top-0 end-0 bg-brand text-white text-xs min-w-6 h-6 px-1 rounded-es-lg flex items-center justify-center font-bold tabular-nums z-10">
                    {isWeighedProduct(product)
                      ? `${formatWeight(inCartQty, clampWeightPrecision(product.weight_precision), locale)} ${unitLabel(product.sale_unit)}`
                      : inCartQty}
                  </span>
                )}

                {showProductImages && (
                  <div className="w-full aspect-square rounded-lg mb-2 relative overflow-hidden">
                    {/* Always-visible background tile — no flash when image loads */}
                    <div
                      className="absolute inset-0 flex items-center justify-center"
                      style={{ backgroundColor: nameToColor(product.name) }}
                    >
                      <span className="text-2xl font-bold text-white/80">
                        {product.name.substring(0, 2).toUpperCase()}
                      </span>
                    </div>

                    {/* Image overlays the tile when available */}
                    {product.has_image && (
                      <img
                        src={`${api.defaults.baseURL}/products/${product.id}/image?t=${product.updated_at ? parseDbTimestamp(product.updated_at).getTime() : 0}`}
                        alt={product.name}
                        className="absolute inset-0 w-full h-full object-cover rounded-lg"
                        onError={(e) => {
                          (e.target as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    )}

                    {product.tags && product.tags.length > 0 && (
                      <span className="absolute bottom-1.5 end-1.5 z-10">
                        <TagBadge tag={product.tags[0]} />
                      </span>
                    )}
                  </div>
                )}

                <h3 className="font-medium text-foreground text-sm line-clamp-2 leading-snug">{product.name}</h3>
                <div className="flex items-center justify-between mt-1">
                  <p className="text-brand font-bold">
                    {priceField === 'cost' && (product.cost === null || product.cost === undefined)
                      ? <span className="text-muted-foreground font-normal">—</span>
                      : fmt(Number(priceField === 'cost' ? product.cost : product.price))}
                  </p>
                  <div className="flex items-center gap-1 shrink-0">
                    {!showProductImages && product.tags && product.tags.length > 0 && (
                      <TagBadge tag={product.tags[0]} />
                    )}
                    {showAddonHint && product.addon_groups && product.addon_groups.length > 0 && (
                      <span
                        className="touch-target -me-2 -my-2 rounded-lg text-gray-400"
                        title={t('customisable')}
                        aria-label={t('customisable')}
                      >
                        <SlidersHorizontal size={16} />
                      </span>
                    )}
                  </div>
                </div>

              </button>
            );
          })}
        </div>
        {onCreateProduct && query && filtered.length === 0 && (
          <div className="flex flex-col items-center gap-3 py-12 text-center">
            <p className="text-sm text-muted-foreground">{t('noProductMatches', { text: search.trim() })}</p>
            <button
              type="button"
              onClick={() => onCreateProduct(search.trim())}
              className="touch-target gap-2 rounded-xl bg-brand px-5 font-medium text-white transition-colors hover:bg-brand/90"
            >
              <PackagePlus size={18} />
              {t('createProductFromSearch')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
