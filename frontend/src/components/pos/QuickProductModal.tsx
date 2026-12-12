'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { Loader2, PackagePlus, X } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import api from '@/lib/api';
import { parseCurrencyAmountInput } from '@/lib/currency-input';
import { productErrorMessage } from '@/lib/product-errors';
import { getCurrencyUnitAdapter } from '@/lib/countries';
import { useAuthStore } from '@/store/auth';
import type { Category, Product } from '@/lib/types';

interface Props {
  /** What the cashier typed or scanned; null keeps the dialog closed. */
  initialText: string | null;
  categories: Category[];
  onClose: () => void;
  onCreated: (product: Product) => void;
}

const looksLikeBarcode = (text: string) => /^\d{4,}$/.test(text.trim());
const FIELD_CLASS = 'w-full px-3 py-2 text-sm border border-border rounded-lg bg-background text-foreground outline-none focus:ring-2 focus:ring-brand/30';

/** Creates a catalog product from the POS when a search or scan finds nothing. */
export default function QuickProductModal({ initialText, categories, onClose, onCreated }: Props) {
  const open = initialText !== null;
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      {open && (
        <QuickProductForm key={initialText} initialText={initialText} categories={categories} onClose={onClose} onCreated={onCreated} />
      )}
    </Dialog>
  );
}

function QuickProductForm({ initialText, categories, onClose, onCreated }: Props & { initialText: string }) {
  const t = useTranslations('pos');
  const tCommon = useTranslations('common');
  const tProducts = useTranslations('products');
  const { currentTenant } = useAuthStore();
  const { maxDecimals } = getCurrencyUnitAdapter(currentTenant?.currency || 'INR', currentTenant?.country);

  const scanned = looksLikeBarcode(initialText);
  const [name, setName] = useState(scanned ? '' : initialText.trim());
  const [barcode, setBarcode] = useState(scanned ? initialText.trim() : '');
  const [priceInput, setPriceInput] = useState('');
  const [costInput, setCostInput] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [saving, setSaving] = useState(false);

  const price = parseCurrencyAmountInput(priceInput, maxDecimals);
  const cost = costInput.trim() === '' ? null : parseCurrencyAmountInput(costInput, maxDecimals);
  const valid = name.trim() !== '' && price !== null && price >= 0 && (costInput.trim() === '' || cost !== null);

  const submit = async () => {
    if (!valid || saving) return;
    setSaving(true);
    try {
      const { data } = await api.post('/products', {
        name: name.trim(),
        price,
        cost_price: cost,
        barcode: barcode.trim() || null,
        category_id: categoryId || null,
        is_active: true,
      });
      // The create response is the raw row (tags still JSON text); the single-product read has the list's shape.
      const created = data.product as Product;
      const product = await api.get(`/products/${created.id}`)
        .then((res) => res.data.product as Product)
        .catch(() => ({ ...created, tags: [], category: categories.find((c) => String(c.id) === categoryId) || null }) as Product);
      toast.success(t('quickProductCreated', { name: name.trim() }));
      onCreated(product);
    } catch (err) {
      const { key, values } = productErrorMessage(err);
      toast.error(tProducts(key, values));
    } finally {
      setSaving(false);
    }
  };

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') void submit();
  };

  return (
    <DialogContent className="max-w-md">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <PackagePlus size={16} />
          {t('quickProductTitle')}
        </DialogTitle>
      </DialogHeader>
      <p className="text-xs text-muted-foreground -mt-2">{t('quickProductHint')}</p>

      <div className="space-y-3">
        <div>
          <label htmlFor="quick-product-name" className="block text-sm text-muted-foreground mb-1">{t('quickProductName')} *</label>
          <input id="quick-product-name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter}
            autoFocus={!scanned} className={FIELD_CLASS} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="quick-product-price" className="block text-sm text-muted-foreground mb-1">{t('quickProductPrice')} *</label>
            <input id="quick-product-price" inputMode="decimal" value={priceInput} onChange={(e) => setPriceInput(e.target.value)}
              onKeyDown={onEnter} className={FIELD_CLASS} />
          </div>
          <div>
            <label htmlFor="quick-product-cost" className="block text-sm text-muted-foreground mb-1">{t('quickProductCost')}</label>
            <input id="quick-product-cost" inputMode="decimal" value={costInput} onChange={(e) => setCostInput(e.target.value)}
              onKeyDown={onEnter} className={FIELD_CLASS} />
          </div>
        </div>
        <div>
          <label htmlFor="quick-product-barcode" className="block text-sm text-muted-foreground mb-1">{t('quickProductBarcode')}</label>
          <input id="quick-product-barcode" value={barcode} onChange={(e) => setBarcode(e.target.value)} onKeyDown={onEnter}
            className={`${FIELD_CLASS} font-mono`} />
        </div>
        {categories.length > 0 && (
          <div>
            <label htmlFor="quick-product-category" className="block text-sm text-muted-foreground mb-1">{t('quickProductCategory')}</label>
            <select id="quick-product-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={FIELD_CLASS}>
              <option value="">{t('quickProductNoCategory')}</option>
              {categories.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
            </select>
          </div>
        )}
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={saving}>
          <X size={14} />
          {tCommon('cancel')}
        </Button>
        <Button onClick={submit} disabled={saving || !valid}>
          {saving ? <Loader2 size={14} className="animate-spin" /> : <PackagePlus size={14} />}
          {t('quickProductCreate')}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
