import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useGoldShop } from '../context/GoldShopContext';
import { useDialog } from '../context/DialogContext';
import {
  TransactionItem,
  GoldPurity,
  Customer,
  Transaction,
  InventoryItem,
} from '../types/gold';
import {
  formatMMK,
  formatBaht,
  formatKPYMyanmar,
  kpyToYway,
  ywayToKpy,
  calculateNetWeight,
  calculateNetFromParts,
  estimateSellingPrice,
  calculateSaleLineBreakdown,
  calculateGoldValuation,
  generateInvoiceNo,
  PURITY_LABELS,
  gramsToKpy,
  kpyToGrams,
  KYAT_TO_GRAMS,
  bahtToMmk,
  mmkToBaht,
  resolveBahtMmkRate,
  calculateThaiGoldPrice,
  normalizeBarcode,
  isThaiPurityCode,
} from '../utils/goldCalculations';
import {
  ReceiptText,
  ShoppingBag,
  ArrowDownLeft,
  ArrowLeftRight,
  Search,
  Plus,
  Trash2,
  Printer,
  PackageMinus,
  PackagePlus,
  CheckCircle,
  Sparkles,
  Barcode,
  X,
  LayoutGrid,
  List,
  Check,
  AlertTriangle,
  Loader2,
} from 'lucide-react';
import { ModalOverlay } from './ModalOverlay';
import { NumberInput } from './NumberInput';
import { CustomerSearchSelect } from './CustomerSearchSelect';
import { InventorySearchSelect } from './InventorySearchSelect';
import { formatDate, calendarDaysSince } from '../utils/dateFormat';

type PosMode = 'SALE' | 'PURCHASE' | 'EXCHANGE' | 'SHOP_OUT' | 'OTHER_IN';

type Props = {
  /** When set, locks to one mode. When omitted, shows SALE / PURCHASE / EXCHANGE tabs. */
  mode?: PosMode;
};

type ThaiSaleCurrency = 'MMK' | 'BAHT';

type ThaiLineAmounts = {
  gold_amount: number;
  craftsmanship_fee: number;
  stone_price: number;
  wastage_amount: number;
  subtotal: number;
  gold_price_snapshot: number;
};

function thaiFxRates(shopSettings?: {
  thai_gold_baht?: number;
  baht_mmk_rate?: number;
  baht_to_mmk_buy?: number;
  baht_to_mmk_sell?: number;
}) {
  return {
    thaiBahtRate: shopSettings?.thai_gold_baht || 65000,
    bahtMmkRate: resolveBahtMmkRate(shopSettings),
  };
}

/** Thai sale line calculated from live daily Thai Gold Baht rate & FX rate (with fallback to stored price if weight unit is missing). */
function buildThaiSaleLine(
  inv: Pick<
    InventoryItem,
    | 'thai_weight_unit'
    | 'craftsmanship_fee'
    | 'craftsmanship_profit_fee'
    | 'stone_price'
    | 'stone_profit_price'
    | 'selling_price_estimated'
    | 'craftsmanship_fee_baht'
    | 'craftsmanship_profit_fee_baht'
    | 'selling_price_baht'
    | 'baht_mmk_rate'
    | 'thai_gold_baht_snapshot'
  >,
  currency: ThaiSaleCurrency,
  shopSettings?: {
    thai_gold_baht?: number;
    baht_mmk_rate?: number;
    baht_to_mmk_buy?: number;
    baht_to_mmk_sell?: number;
  }
): ThaiLineAmounts {
  const { thaiBahtRate, bahtMmkRate } = thaiFxRates(shopSettings);
  const itemRate =
    Number(inv.baht_mmk_rate) > 0 ? Number(inv.baht_mmk_rate) : bahtMmkRate;

  const craftMmkStored =
    Number(inv.craftsmanship_fee || 0) + Number(inv.craftsmanship_profit_fee || 0);
  const craftBahtStored =
    Number(inv.craftsmanship_fee_baht || 0) +
    Number(inv.craftsmanship_profit_fee_baht || 0);
  const craftBaht =
    craftBahtStored > 0 || craftMmkStored === 0
      ? craftBahtStored
      : mmkToBaht(craftMmkStored, itemRate);
  const craftMmk = Math.round(bahtToMmk(craftBaht, bahtMmkRate));

  const grams = Number(inv.thai_weight_unit || 0);
  let goldBaht: number;
  let sellBaht: number;
  let goldMmk: number;
  let sellMmk: number;

  if (grams > 0) {
    const calc = calculateThaiGoldPrice(grams, thaiBahtRate, craftBaht);
    goldBaht = calc.baseGoldPrice;
    sellBaht = calc.totalPrice;
    sellMmk = Math.round(bahtToMmk(sellBaht, bahtMmkRate));
    goldMmk = Math.max(0, sellMmk - craftMmk);
  } else {
    const sellMmkStored = Number(inv.selling_price_estimated || 0);
    const sellBahtStored = Number(inv.selling_price_baht || 0);
    sellBaht =
      sellBahtStored > 0 ? sellBahtStored : mmkToBaht(sellMmkStored, itemRate);
    sellMmk =
      sellBaht > 0 ? Math.round(bahtToMmk(sellBaht, bahtMmkRate)) : sellMmkStored;
    goldBaht = Math.max(0, sellBaht - craftBaht);
    goldMmk = Math.max(0, sellMmk - craftMmk);
  }

  const thaiSnap = thaiBahtRate;

  if (currency === 'BAHT') {
    return {
      gold_amount: Number(goldBaht.toFixed(2)),
      craftsmanship_fee: Number(craftBaht.toFixed(2)),
      stone_price: 0,
      wastage_amount: 0,
      subtotal: Math.max(0, Number(sellBaht.toFixed(2))),
      gold_price_snapshot: thaiSnap,
    };
  }

  return {
    gold_amount: Math.round(goldMmk),
    craftsmanship_fee: Math.round(craftMmk),
    stone_price: 0,
    wastage_amount: 0,
    subtotal: Math.max(0, Math.round(sellMmk)),
    gold_price_snapshot: Math.round(bahtToMmk(thaiSnap, bahtMmkRate)),
  };
}

function thaiDisplayPrices(
  inv: InventoryItem,
  shopSettings?: {
    thai_gold_baht?: number;
    baht_mmk_rate?: number;
    baht_to_mmk_buy?: number;
    baht_to_mmk_sell?: number;
  }
) {
  const bahtLine = buildThaiSaleLine(inv, 'BAHT', shopSettings);
  const mmkLine = buildThaiSaleLine(inv, 'MMK', shopSettings);
  return { baht: bahtLine.subtotal, mmk: mmkLine.subtotal };
}

/** Inventory အလျော့တွက် weight → MMK (same basis as voucher: Net − (Gross − Gem)). */
function inventoryWastageMmk(
  inv: InventoryItem,
  purity: GoldPurity,
  pricePerKyat: number
): number {
  if (!(pricePerKyat > 0)) return 0;
  const grossY = kpyToYway(inv.weight_kyat, inv.weight_pae, inv.weight_yway);
  const gemY = kpyToYway(
    inv.gemstone_weight_kyat || 0,
    inv.gemstone_weight_pae || 0,
    inv.gemstone_weight_yway || 0
  );
  const netY = kpyToYway(inv.net_weight_kyat, inv.net_weight_pae, inv.net_weight_yway);
  const wasteY = netY - (grossY - gemY);
  if (!(wasteY > 0)) return 0;
  return calculateGoldValuation(ywayToKpy(wasteY), purity, pricePerKyat, pricePerKyat).goldAmount;
}

function bahtCartLineToMmk(
  item: TransactionItem,
  shopSettings?: {
    baht_mmk_rate?: number;
    baht_to_mmk_buy?: number;
    baht_to_mmk_sell?: number;
  }
): TransactionItem {
  const { bahtMmkRate } = thaiFxRates(shopSettings);
  const gold = Math.round(bahtToMmk(Number(item.gold_amount || 0), bahtMmkRate));
  const craft = Math.round(bahtToMmk(Number(item.craftsmanship_fee || 0), bahtMmkRate));
  return {
    ...item,
    gold_amount: gold,
    craftsmanship_fee: craft,
    stone_price: 0,
    wastage_amount: 0,
    subtotal: Math.max(0, gold + craft),
    gold_price_snapshot: Math.round(
      bahtToMmk(Number(item.gold_price_snapshot || 0), bahtMmkRate)
    ),
  };
}

export const PosView: React.FC<Props> = ({ mode }) => {
  const {
    inventory,
    transactions,
    customers,
    addCustomer,
    goldPrices,
    createTransaction,
    language,
    setSelectedVoucher,
    getLivePriceForPurity,
    getBuyPriceForPurity,
    isThaiGoldClass,
    shopSettings,
    masterCategories,
    refreshData,
  } = useGoldShop();

  const getPurityLabel = (code?: string) => {
    if (!code) return '';
    const found = masterCategories.find(
      (c) => c.category_group === 'GOLD_CLASS' && c.code === code
    );
    if (found) {
      return language === 'MM' ? found.name_mm : found.name_en || found.name_mm;
    }
    const fallback = PURITY_LABELS[code];
    if (fallback) return language === 'MM' ? fallback.mm : fallback.en;
    return code;
  };
  const dialog = useDialog();

  const kyatToGrams = shopSettings?.kyat_to_grams || KYAT_TO_GRAMS;
  const productCategories = useMemo(
    () =>
      masterCategories.filter(
        (c) => (c.category_group || 'PRODUCT') === 'PRODUCT' || c.category_group === 'OTHER'
      ),
    [masterCategories]
  );

  const [activeSubTab, setActiveSubTab] = useState<PosMode>(mode || 'SALE');

  useEffect(() => {
    if (mode) setActiveSubTab(mode);
  }, [mode]);

  const showModeTabs = !mode;

  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [draftCustomerName, setDraftCustomerName] = useState('');
  const [draftCustomerNrc, setDraftCustomerNrc] = useState('');
  const [draftCustomerPhone, setDraftCustomerPhone] = useState('');
  const [draftCustomerAddress, setDraftCustomerAddress] = useState('');
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [completingSale, setCompletingSale] = useState(false);

  // Keep selected customer in sync after list refresh
  useEffect(() => {
    setSelectedCustomer((prev) => {
      if (!prev) return null;
      return customers.find((c) => c.id === prev.id) || null;
    });
  }, [customers]);

  // When picking existing customer, fill draft fields for display
  useEffect(() => {
    if (selectedCustomer) {
      setDraftCustomerName(selectedCustomer.name);
      setDraftCustomerNrc(selectedCustomer.nrc || '');
      setDraftCustomerPhone(selectedCustomer.phone || '');
      setDraftCustomerAddress(selectedCustomer.address || '');
    }
  }, [selectedCustomer]);

  const clearCustomerDraft = () => {
    setSelectedCustomer(null);
    setDraftCustomerName('');
    setDraftCustomerNrc('');
    setDraftCustomerPhone('');
    setDraftCustomerAddress('');
  };

  const [cartItems, setCartItems] = useState<TransactionItem[]>([]);
  const [inventorySearch, setInventorySearch] = useState('');
  const [stockCategory, setStockCategory] = useState<string>('MYANMAR_GOLD');
  const [thaiSaleCurrency, setThaiSaleCurrency] = useState<ThaiSaleCurrency>('MMK');
  const [stockView, setStockView] = useState<'grid' | 'list'>('grid');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'KPAY' | 'WAVEPAY' | 'BANK_TRANSFER' | 'CARD'>('CASH');
  const [amountPaidInput, setAmountPaidInput] = useState<string>('');
  const [saleNotes, setSaleNotes] = useState('');

  const cartIds = useMemo(
    () => new Set(cartItems.map((c) => c.item_id).filter(Boolean) as string[]),
    [cartItems]
  );

  const inStockItems = useMemo(
    () => inventory.filter((i) => i.status === 'IN_STOCK'),
    [inventory]
  );

  const isThaiItem = (i: { item_type?: string; purity?: string }) =>
    isThaiGoldClass(i.purity, i.item_type);

  const filteredStock = useMemo(() => {
    const raw = inventorySearch.trim();
    const qNorm = normalizeBarcode(raw).toLowerCase();
    const qLower = raw.toLowerCase();
    return inStockItems.filter((i) => {
      if (stockCategory === 'THAI_GOLD') {
        if (!isThaiItem(i)) return false;
      } else if (stockCategory === 'MYANMAR_GOLD') {
        if (isThaiItem(i)) return false;
      }
      if (!raw) return true;
      const bNorm = normalizeBarcode(i.barcode).toLowerCase();
      return (
        bNorm.includes(qNorm) ||
        i.barcode.toLowerCase().includes(qLower) ||
        i.name_mm.toLowerCase().includes(qLower) ||
        i.name.toLowerCase().includes(qLower) ||
        i.category.toLowerCase().includes(qLower)
      );
    });
  }, [inStockItems, inventorySearch, stockCategory]);

  const stockFilterChips = useMemo(
    () => [
      { id: 'THAI_GOLD', labelMM: 'ထိုင်းရွှေ', labelEN: 'Thai Gold' },
      { id: 'MYANMAR_GOLD', labelMM: 'မြန်မာရွှေ', labelEN: 'Myanmar Gold' },
    ],
    []
  );

  const stockGrouped = useMemo(() => {
    const list = (items: typeof filteredStock) =>
      [...items].sort((a, b) =>
        (a.name_mm || a.name).localeCompare(b.name_mm || b.name)
      );

    if (stockCategory === 'THAI_GOLD') {
      return [
        {
          key: 'THAI_GOLD',
          label: language === 'MM' ? 'ထိုင်းရွှေ' : 'Thai Gold',
          items: list(filteredStock),
        },
      ];
    }
    return [
      {
        key: 'MYANMAR_GOLD',
        label: language === 'MM' ? 'မြန်မာရွှေ' : 'Myanmar Gold',
        items: list(filteredStock),
      },
    ];
  }, [filteredStock, stockCategory, language]);

  const stockItemCount = useMemo(
    () => stockGrouped.reduce((n, g) => n + g.items.length, 0),
    [stockGrouped]
  );
  useEffect(() => {
    if (activeSubTab === 'SALE') searchInputRef.current?.focus();
  }, [activeSubTab]);

  const addItemFromInventory = (itemId: string) => {
    const inv = inventory.find((i) => i.id === itemId);
    if (!inv) {
      void dialog.alert(
        language === 'MM'
          ? 'ရွေးချယ်ထားသော ပစ္စည်းကို စတော့စာရင်းတွင် မတွေ့ရှိပါ'
          : 'Selected item not found in inventory'
      );
      return;
    }
    if (inv.status !== 'IN_STOCK') {
      void dialog.alert(
        language === 'MM'
          ? `ပစ္စည်း "${inv.name_mm || inv.name}" (${inv.barcode}) သည် စတော့ထဲတွင် မရှိတော့ပါ (ရောင်းချပြီး သို့မဟုတ် ထုတ်ယူပြီးဖြစ်ပါသည်)`
          : `Item "${inv.name || inv.name_mm}" (${inv.barcode}) is no longer in stock`
      );
      return;
    }
    if (cartItems.some((c) => c.item_id === inv.id)) {
      void dialog.alert(language === 'MM' ? 'ဤပစ္စည်းသည် စာရင်းထဲတွင် ရောက်ရှိနေပြီးဖြစ်ပါသည်' : 'Item is already in cart');
      return;
    }
    const cartHasThai = cartItems.some((c) => isThaiItem(c));
    const cartHasMm = cartItems.some((c) => !isThaiItem(c));
    if (cartHasThai && !isThaiItem(inv)) {
      void dialog.alert(
        language === 'MM'
          ? 'ထိုင်းရွှေနဲ့ မြန်မာရွှေ တူတူရောင်းလို့ မရပါ — မြန်မာရွှေမထည့်မီ ထိုင်းရွှေကို ဖယ်ပါ'
          : 'Cannot mix Thai and Myanmar gold — clear Thai items first'
      );
      return;
    }
    if (cartHasMm && isThaiItem(inv)) {
      void dialog.alert(
        language === 'MM'
          ? 'ထိုင်းရွှေနဲ့ မြန်မာရွှေ တူတူရောင်းလို့ မရပါ — ထိုင်းရွှေမထည့်မီ မြန်မာရွှေကို ဖယ်ပါ'
          : 'Cannot mix Thai and Myanmar gold — clear Myanmar items first'
      );
      return;
    }
    if (thaiSaleCurrency === 'BAHT' && !isThaiItem(inv)) {
      void dialog.alert(
        language === 'MM'
          ? 'Baht ငွေကြေးရွေးထားချိန်တွင် မြန်မာရွှေ မထည့်နိုင်ပါ — MMK သို့ ပြောင်းပါ'
          : 'Myanmar gold cannot be added while Baht currency is selected — switch to MMK'
      );
      return;
    }
    const netKpy = { kyat: inv.net_weight_kyat, pae: inv.net_weight_pae, yway: inv.net_weight_yway };
    const gemKpy = {
      kyat: inv.gemstone_weight_kyat || 0,
      pae: inv.gemstone_weight_pae || 0,
      yway: inv.gemstone_weight_yway || 0,
    };

    let gold_amount: number;
    let craftsmanship_fee: number;
    let stone_price: number;
    let subtotal: number;
    let gold_price_snapshot: number;

    if (isThaiItem(inv)) {
      const line = buildThaiSaleLine(inv, thaiSaleCurrency, shopSettings);
      gold_amount = line.gold_amount;
      craftsmanship_fee = line.craftsmanship_fee;
      stone_price = line.stone_price;
      subtotal = line.subtotal;
      gold_price_snapshot = line.gold_price_snapshot;
    } else {
      const pure16Price = goldPrices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 5750000;
      const specificPrice = getLivePriceForPurity(inv.purity);
      const breakdown = calculateSaleLineBreakdown({
        purity: inv.purity,
        itemType: inv.item_type,
        netWeight: netKpy,
        thaiWeightUnit: inv.thai_weight_unit,
        craftsmanshipFee: inv.craftsmanship_fee + (inv.craftsmanship_profit_fee || 0),
        stonePrice: (inv.stone_price || 0) + (inv.stone_profit_price || 0),
        pricePerKyat16Pe: pure16Price,
        specificSellPrice: specificPrice,
      });
      gold_amount = breakdown.goldAmount;
      craftsmanship_fee = breakdown.craftsmanshipFee;
      stone_price = breakdown.stonePrice;
      subtotal = breakdown.lineSubtotal;
      gold_price_snapshot = breakdown.effectivePricePerKyat;
    }

    const wastage_amount = isThaiItem(inv)
      ? 0
      : inventoryWastageMmk(inv, inv.purity, gold_price_snapshot);

    setCartItems((prev) => [
      ...prev,
      {
        id: `item-${Date.now()}-${Math.random()}`,
        transaction_id: '',
        item_id: inv.id,
        barcode: inv.barcode,
        item_name: inv.name_mm || inv.name,
        category: inv.category,
        weight: { kyat: inv.weight_kyat, pae: inv.weight_pae, yway: inv.weight_yway },
        gemstone_weight: gemKpy,
        net_weight: netKpy,
        purity: inv.purity,
        gold_price_snapshot,
        gold_amount,
        craftsmanship_fee,
        stone_price,
        wastage_amount,
        subtotal,
        item_type: inv.item_type,
        thai_weight_unit: inv.thai_weight_unit,
      },
    ]);
    setInventorySearch('');
    searchInputRef.current?.focus();
  };

  const applyThaiSaleCurrency = (next: ThaiSaleCurrency) => {
    if (next === 'BAHT') {
      const hasMyanmar = cartItems.some((i) => !isThaiItem(i));
      if (hasMyanmar) {
        void dialog.alert(
          language === 'MM'
            ? 'Baht ရွေးရန် မြန်မာရွှေကို ဘောင်ချာမှ ဖယ်ပါ'
            : 'Remove Myanmar gold from cart before selecting Baht'
        );
        return;
      }
      setStockCategory('THAI_GOLD');
    }
    setThaiSaleCurrency(next);
    setCartItems((prev) =>
      prev.map((item) => {
        if (!isThaiItem(item) || !item.item_id) return item;
        const inv = inventory.find((i) => i.id === item.item_id);
        if (!inv) return item;
        const line = buildThaiSaleLine(inv, next, shopSettings);
        return {
          ...item,
          gold_amount: line.gold_amount,
          craftsmanship_fee: line.craftsmanship_fee,
          stone_price: line.stone_price,
          wastage_amount: 0,
          subtotal: line.subtotal,
          gold_price_snapshot: line.gold_price_snapshot,
        };
      })
    );
  };

  const playScanBeep = () => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1400, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.09);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.09);
    } catch {
      // Audio context might be restricted before first user interaction
    }
  };

  const handleScanBarcode = (rawQuery?: string) => {
    const q = normalizeBarcode(rawQuery !== undefined ? rawQuery : inventorySearch);
    if (!q) return;

    // Exact barcode matches still in stock and not already on the cart (Thai may share one barcode)
    const availableExact = inStockItems.filter(
      (i) =>
        normalizeBarcode(i.barcode).toLowerCase() === q.toLowerCase() && !cartIds.has(i.id)
    );

    if (availableExact.length > 0) {
      playScanBeep();
      addItemFromInventory(availableExact[0].id);
      return;
    }

    const sameBarcodeInCart = cartItems.find(
      (c) => c.barcode && normalizeBarcode(c.barcode).toLowerCase() === q.toLowerCase()
    );
    if (sameBarcodeInCart) {
      void dialog.alert(
        language === 'MM'
          ? `ပစ္စည်း "${sameBarcodeInCart.item_name}" (${sameBarcodeInCart.barcode}) အတွက် လက်ကျန်ယူနစ် မရှိတော့ပါ (ဘောင်ချာထဲ ရောက်ပြီး)`
          : `No remaining units for "${sameBarcodeInCart.item_name}" (${sameBarcodeInCart.barcode}) — already on the voucher.`
      );
      setInventorySearch('');
      searchInputRef.current?.focus();
      return;
    }

    // 3. Fallback: If 1 unique item matches the search query in filteredStock
    if (filteredStock.length === 1 && !cartIds.has(filteredStock[0].id)) {
      playScanBeep();
      addItemFromInventory(filteredStock[0].id);
      return;
    }

    // 4. Was this item in inventory but SOLD or OUT?
    const nonStock = inventory.find(
      (i) => normalizeBarcode(i.barcode).toLowerCase() === q.toLowerCase()
    );
    if (nonStock) {
      const statusLabel =
        nonStock.status === 'SOLD'
          ? (language === 'MM' ? 'ရောင်းချပြီးဖြစ်ပါသည်' : 'already SOLD')
          : (language === 'MM' ? `စတော့တွင်မရှိပါ (${nonStock.status})` : `not in stock (${nonStock.status})`);
      void dialog.alert(
        language === 'MM'
          ? `ဘားကုဒ် "${q}" ၏ ပစ္စည်း "${nonStock.name_mm || nonStock.name}" သည် ${statusLabel}။`
          : `Item with barcode "${q}" is ${statusLabel}.`
      );
      setInventorySearch('');
      searchInputRef.current?.focus();
      return;
    }

    // 5. Not found
    void dialog.alert(
      language === 'MM'
        ? `ဘားကုဒ် "${q}" နှင့် ကိုက်ညီသော စတော့ပစ္စည်း မတွေ့ရှိပါ!`
        : `No in-stock item found matching barcode "${q}".`
    );
    setInventorySearch('');
    searchInputRef.current?.focus();
  };

  const handleScanBarcodeRef = useRef(handleScanBarcode);
  handleScanBarcodeRef.current = handleScanBarcode;

  // Auto-add pending barcode sent from BarcodeScannerModal
  useEffect(() => {
    try {
      const pending = sessionStorage.getItem('goldms_pos_pending_barcode');
      if (pending) {
        sessionStorage.removeItem('goldms_pos_pending_barcode');
        handleScanBarcode(pending);
      }
    } catch {
      // ignore
    }
  }, []);

  // Global Barcode Scanner listener: catches rapid bursts from hardware scanners anywhere on screen
  useEffect(() => {
    let scanBuffer = '';
    let lastKeyTime = Date.now();

    const onKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if any modal popup or dialog is open
      const hasModal = document.querySelector('[role="dialog"]') || document.querySelector('.modal-overlay');
      if (hasModal) return;

      const activeEl = document.activeElement;
      const isInput =
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        activeEl instanceof HTMLSelectElement;

      const now = Date.now();
      const interval = now - lastKeyTime;
      lastKeyTime = now;

      if (e.key === 'Enter') {
        // Barcode scanners type very rapidly (characters within ~20-50ms)
        if (scanBuffer.length >= 2 && interval < 120) {
          e.preventDefault();
          const code = normalizeBarcode(scanBuffer);
          scanBuffer = '';
          handleScanBarcodeRef.current(code);
          return;
        }

        // If the user was typing in the inventory search input and pressed Enter
        if (activeEl === searchInputRef.current) {
          e.preventDefault();
          const val = normalizeBarcode(searchInputRef.current.value);
          if (val) {
            handleScanBarcodeRef.current(val);
          }
          scanBuffer = '';
          return;
        }

        scanBuffer = '';
        return;
      }

      // Ignore modifier keys
      if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) {
        return;
      }

      // Barcode scanners deliver characters in rapid succession (< 90ms per char)
      if (interval > 90) {
        scanBuffer = e.key;
      } else {
        scanBuffer += e.key;
      }

      // If scanner is typing outside an input field, prevent default so it doesn't trigger hotkeys or scrolls
      if (scanBuffer.length >= 2 && !isInput && interval < 90) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Auto-focus search input on mount
  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  const tryAddByBarcode = handleScanBarcode;

  const removeCartItem = (id: string) => setCartItems(cartItems.filter((i) => i.id !== id));

  const totalGoldAmount = cartItems.reduce((sum, i) => sum + Number(i.gold_amount || 0), 0);
  const totalCraftsmanshipCart = cartItems.reduce((sum, i) => sum + i.craftsmanship_fee, 0);
  const totalStoneCart = cartItems.reduce((sum, i) => sum + Number(i.stone_price || 0), 0);
  const totalWastageCart = cartItems.reduce((sum, i) => sum + Number(i.wastage_amount || 0), 0);
  const subtotalCart = cartItems.reduce((sum, i) => sum + i.subtotal, 0);
  const cartHasThai = cartItems.some((i) => isThaiItem(i));
  const isThaiOnlyCart =
    cartItems.length > 0 && cartItems.every((i) => isThaiItem(i));
  // MMK / Baht ရွေးခွင့် — ထိုင်းရွှေ category ရောင်းချိန်မှသာ
  const showThaiCurrencyToggle = stockCategory === 'THAI_GOLD';
  const saleInBaht = stockCategory === 'THAI_GOLD' && thaiSaleCurrency === 'BAHT';
  const formatSaleMoney = (n: number) => (saleInBaht ? formatBaht(n) : formatMMK(n));
  // ထိုင်းရွှေအရောင်း — ရွှေချိန်တန်ဖိုး + လက်ခ (− လျော့ငွေ)
  const thaiSaleMode = stockCategory === 'THAI_GOLD' || isThaiOnlyCart;
  const effectiveDiscount = Number(discountAmount || 0);
  const totalSaleAmount = Math.max(
    0,
    thaiSaleMode
      ? totalGoldAmount + totalCraftsmanshipCart - effectiveDiscount
      : subtotalCart - effectiveDiscount
  );
  const totalCartGrams = cartItems.reduce((sum, i) => {
    if (i.item_type === 'THAI_GOLD' && i.thai_weight_unit) return sum + Number(i.thai_weight_unit);
    return sum + kpyToGrams(i.net_weight, kyatToGrams);
  }, 0);
  const totalGemGrams = cartItems.reduce((sum, i) => {
    if (isThaiItem(i)) return sum;
    const gem = i.gemstone_weight || { kyat: 0, pae: 0, yway: 0 };
    return sum + kpyToGrams(gem, kyatToGrams);
  }, 0);
  /** အလျော့တွက် weight in ရွေး (not grams): Net − (Gross − Gem) */
  const totalWastageYway = cartItems.reduce((sum, i) => {
    if (isThaiItem(i)) return sum;
    const gross = i.weight || { kyat: 0, pae: 0, yway: 0 };
    const gem = i.gemstone_weight || { kyat: 0, pae: 0, yway: 0 };
    const net = i.net_weight || { kyat: 0, pae: 0, yway: 0 };
    const wasteY =
      kpyToYway(net.kyat, net.pae, net.yway) -
      (kpyToYway(gross.kyat, gross.pae, gross.yway) - kpyToYway(gem.kyat, gem.pae, gem.yway));
    return sum + (wasteY > 0 ? wasteY : 0);
  }, 0);
  const thaiQtyByGram = cartItems
    .filter((i) => i.item_type === 'THAI_GOLD')
    .reduce<Record<string, number>>((acc, i) => {
      const key = String(i.thai_weight_unit || 0);
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});
  const effectivePaidAmount = amountPaidInput === '' ? totalSaleAmount : Number(amountPaidInput);
  const remainingCreditAmount = Math.max(0, totalSaleAmount - effectivePaidAmount);

  const handleCompleteSale = async () => {
    if (completingSale) return;
    if (cartItems.length === 0) {
      void dialog.alert(language === 'MM' ? 'ရောင်းချမည့် ပစ္စည်းထည့်သွင်းပါ' : 'Please add items to sell');
      return;
    }
    const seenIds = new Set<string>();
    for (const ci of cartItems) {
      if (!ci.item_id) {
        void dialog.alert(
          language === 'MM'
            ? `စတော့စာရင်းတွင် မရှိသော ပစ္စည်း ("${ci.item_name}") ကို ရောင်းချ၍ မရပါ`
            : `Cannot sell item "${ci.item_name}" because it is not linked to inventory`
        );
        return;
      }
      if (seenIds.has(ci.item_id)) {
        void dialog.alert(
          language === 'MM'
            ? `ပစ္စည်း "${ci.item_name}" သည် ဘောင်ချာထဲတွင် နှစ်ခါထပ်နေပါသည်`
            : `Duplicate item "${ci.item_name}" in cart`
        );
        return;
      }
      seenIds.add(ci.item_id);
      const liveInv = inventory.find((i) => i.id === ci.item_id);
      if (!liveInv || liveInv.status !== 'IN_STOCK') {
        void dialog.alert(
          language === 'MM'
            ? `ပစ္စည်း "${ci.item_name}" (${ci.barcode || ''}) သည် စတော့ထဲတွင် မရှိတော့ပါ (ရောင်းချပြီးဖြစ်နေပါသည်)`
            : `Item "${ci.item_name}" is no longer in stock`
        );
        return;
      }
    }
    if (remainingCreditAmount > 0) {
      void dialog.alert(
        language === 'MM'
          ? 'လက်ငင်းရောင်းသာ — ကျသင့်ငွေ အပြည့် လက်ခံငွေ ထည့်ပါ (အရစ်ကျ / အကြွေး မရပါ)'
          : 'Cash sale only — enter full payment (no installment / credit)'
      );
      return;
    }
    if (cartHasThai && cartItems.some((i) => !isThaiItem(i))) {
      void dialog.alert(
        language === 'MM'
          ? 'ထိုင်းရွှေနဲ့ မြန်မာရွှေ တူတူရောင်းလို့ မရပါ'
          : 'Cannot mix Thai and Myanmar gold in one sale'
      );
      return;
    }

    setCompletingSale(true);
    try {
      let customerId = selectedCustomer?.id || '';
      let customerName = selectedCustomer?.name || '';
      let customerPhone = selectedCustomer?.phone || '';

      if (!customerId) {
        const name = draftCustomerName.trim();
        if (!name) {
          void dialog.alert(
            language === 'MM'
              ? 'ဖောက်သည် ရွေးပါ သို့မဟုတ် အမည် ထည့်ပါ'
              : 'Select a customer or enter a name'
          );
          return;
        }
        const phone = draftCustomerPhone.trim() || 'N/A';
        setSavingCustomer(true);
        try {
          const created = await addCustomer(
            name,
            phone,
            draftCustomerAddress.trim() || '',
            draftCustomerNrc.trim()
          );
          setSelectedCustomer(created);
          customerId = created.id;
          customerName = created.name;
          customerPhone = created.phone;
        } catch (err) {
          void dialog.alert(
            language === 'MM'
              ? `ဖောက်သည် သိမ်းမရပါ: ${err instanceof Error ? err.message : String(err)}`
              : `Could not save customer: ${err instanceof Error ? err.message : String(err)}`
          );
          return;
        } finally {
          setSavingCustomer(false);
        }
      }

      // Persist sale in MMK (convert Baht cart via Header FX formula)
      const itemsForApi =
        thaiSaleCurrency === 'BAHT'
          ? cartItems.map((item) =>
              isThaiItem(item) ? bahtCartLineToMmk(item, shopSettings) : item
            )
          : cartItems.map((item) =>
              isThaiItem(item)
                ? {
                    ...item,
                    stone_price: 0,
                    wastage_amount: 0,
                    subtotal: Math.max(
                      0,
                      Number(item.gold_amount || 0) + Number(item.craftsmanship_fee || 0)
                    ),
                  }
                : item
            );
      const craftTotalApi = itemsForApi.reduce((s, i) => s + Number(i.craftsmanship_fee || 0), 0);
      const stoneTotalApi = thaiSaleMode
        ? 0
        : itemsForApi.reduce((s, i) => s + Number(i.stone_price || 0), 0);
      const subtotalApi = itemsForApi.reduce((s, i) => s + Number(i.subtotal || 0), 0);
      const discountMmk =
        thaiSaleCurrency === 'BAHT'
          ? Math.round(bahtToMmk(Number(discountAmount || 0), thaiFxRates(shopSettings).bahtMmkRate))
          : Number(discountAmount || 0);
      const totalMmk = Math.max(0, subtotalApi - discountMmk);
      const remainingMmk = 0;

      const newTxn = await createTransaction({
        invoice_no: generateInvoiceNo('INV'),
        customer_id: customerId,
        customer_name: customerName,
        customer_phone: customerPhone,
        transaction_type: 'SALE',
        items: itemsForApi,
        gold_price_snapshot: itemsForApi[0]?.gold_price_snapshot || 5750000,
        craftsmanship_total: craftTotalApi,
        stone_total: stoneTotalApi,
        discount_amount: discountMmk,
        tax_amount: 0,
        total_amount: totalMmk,
        paid_amount: totalMmk,
        remaining_amount: remainingMmk,
        payment_method: paymentMethod,
        interest_rate: 0,
        credit_due_date: undefined,
        is_installment: false,
        notes:
          thaiSaleCurrency === 'BAHT'
            ? `${saleNotes ? saleNotes + ' — ' : ''}Thai sale priced in Baht (converted to MMK)`
            : saleNotes,
      } as Omit<Transaction, 'id' | 'created_at'>);
      setCartItems([]);
      setDiscountAmount(0);
      setAmountPaidInput('');
      setSaleNotes('');
      setThaiSaleCurrency('MMK');
      setInventorySearch('');
      setPaymentMethod('CASH');
      clearCustomerDraft();
      setSelectedVoucher(newTxn);
    } catch (err) {
      await refreshData();
      void dialog.alert(
        err instanceof Error
          ? err.message
          : language === 'MM'
            ? 'အရောင်းစာရင်းသွင်းရာတွင် အမှားအယွင်းဖြစ်ပွားပါသည်'
            : 'Sale failed'
      );
    } finally {
      setCompletingSale(false);
    }
  };


  // -------------------------------------------------------------
  // PURCHASE STATE (အဝယ် - ရွှေဟောင်းဝယ်ယူခြင်း)
  // -------------------------------------------------------------
  const [purCustomerName, setPurCustomerName] = useState('');
  const [purCustomerPhone, setPurCustomerPhone] = useState('');
  const [purItemName, setPurItemName] = useState('ရွှေဟောင်းဆွဲကြိုး (အလဲ/အဝယ်)');
  const [purCategory, setPurCategory] = useState('NECKLACE');
  const [purPurity, setPurPurity] = useState<GoldPurity>('PE15A');

  const [purGrossKyat, setPurGrossKyat] = useState<number>(0);
  const [purGrossPae, setPurGrossPae] = useState<number>(0);
  const [purGrossYway, setPurGrossYway] = useState<number>(0);
  const [purGrossGrams, setPurGrossGrams] = useState<number>(0);

  // နုတ်ပယ်ချက် = ကျောက်ချိန် သာ
  const [purGemKyat, setPurGemKyat] = useState(0);
  const [purGemPae, setPurGemPae] = useState(0);
  const [purGemYway, setPurGemYway] = useState(0);
  const [purGemGrams, setPurGemGrams] = useState(0);

  const [purPaymentMethod, setPurPaymentMethod] = useState<'CASH' | 'KPAY' | 'WAVEPAY' | 'BANK_TRANSFER'>('CASH');
  const [purNotes, setPurNotes] = useState('ကျောက်ချိန် နုတ်ပြီး ဝယ်ဈေးအတိုင်း ရှင်းပေးသည်။');
  const [purManualAmount, setPurManualAmount] = useState<string>('');
  /** Editable buy price (MMK per kyat) — Myanmar purchase */
  const [purBuyPriceInput, setPurBuyPriceInput] = useState<number>(() => getBuyPriceForPurity('PE15A'));
  /** Editable Thai buy price (Baht per kyat) — Thai purchase */
  const [purBuyPriceBahtInput, setPurBuyPriceBahtInput] = useState<number>(
    () => Number(shopSettings?.thai_gold_baht || 65000)
  );

  const isPurThai = isThaiGoldClass(purPurity);
  const fxRate = resolveBahtMmkRate(shopSettings);
  const purMarketRateMmk = getBuyPriceForPurity(purPurity);
  const purThaiMarketBaht = Number(shopSettings?.thai_gold_baht || 65000);

  // Purchase Net = Gross − Gem (no wastage)
  const purNetKpy = calculateNetFromParts(
    { kyat: purGrossKyat, pae: purGrossPae, yway: purGrossYway },
    { kyat: purGemKyat, pae: purGemPae, yway: purGemYway },
    0,
    0
  );
  const purNetGrams = kpyToGrams(purNetKpy, kyatToGrams);

  const purBuyRateBaht = isPurThai
    ? Number(purBuyPriceBahtInput) || 0
    : mmkToBaht(Number(purBuyPriceInput) || 0, fxRate);
  const purBuyRateMmk = isPurThai
    ? Math.round(bahtToMmk(purBuyRateBaht, fxRate))
    : Number(purBuyPriceInput) || 0;

  const purNetYway = kpyToYway(purNetKpy.kyat, purNetKpy.pae, purNetKpy.yway);
  const purCalcPayoutBaht = isPurThai
    ? calculateThaiGoldPrice(purNetGrams, purBuyRateBaht, 0).baseGoldPrice
    : Number(mmkToBaht(Math.round((purNetYway / 128) * purBuyRateMmk), fxRate).toFixed(2));
  const purCalcPayoutMmk = isPurThai
    ? Math.round(bahtToMmk(purCalcPayoutBaht, fxRate))
    : Math.round((purNetYway / 128) * purBuyRateMmk);
  const purTotalPayout =
    purManualAmount === '' ? purCalcPayoutMmk : Math.max(0, Number(purManualAmount) || 0);
  const purTotalPayoutBaht =
    purManualAmount === ''
      ? purCalcPayoutBaht
      : Number(mmkToBaht(Number(purManualAmount) || 0, fxRate).toFixed(2));

  useEffect(() => {
    if (isThaiGoldClass(purPurity)) {
      setPurBuyPriceBahtInput(Number(shopSettings?.thai_gold_baht || 65000));
    } else {
      setPurBuyPriceInput(getBuyPriceForPurity(purPurity));
    }
    setPurManualAmount('');
  }, [purPurity, shopSettings?.thai_gold_baht]);

  const applyPurGrossFromGrams = (grams: number) => {
    setPurGrossGrams(grams);
    const kpy = gramsToKpy(grams, kyatToGrams);
    setPurGrossKyat(kpy.kyat);
    setPurGrossPae(kpy.pae);
    setPurGrossYway(kpy.yway);
  };

  const applyPurGrossFromKpy = (kyat: number, pae: number, yway: number) => {
    setPurGrossKyat(kyat);
    setPurGrossPae(pae);
    setPurGrossYway(yway);
    setPurGrossGrams(kpyToGrams({ kyat, pae, yway }, kyatToGrams));
  };

  const applyPurGemFromGrams = (grams: number) => {
    setPurGemGrams(grams);
    const kpy = gramsToKpy(grams, kyatToGrams);
    setPurGemKyat(kpy.kyat);
    setPurGemPae(kpy.pae);
    setPurGemYway(kpy.yway);
  };

  const applyPurGemFromKpy = (kyat: number, pae: number, yway: number) => {
    setPurGemKyat(kyat);
    setPurGemPae(pae);
    setPurGemYway(yway);
    setPurGemGrams(kpyToGrams({ kyat, pae, yway }, kyatToGrams));
  };

  const resetPurchaseForm = () => {
    setPurCustomerName('');
    setPurCustomerPhone('');
    setPurItemName('ရွှေဟောင်းဆွဲကြိုး (အလဲ/အဝယ်)');
    setPurCategory('NECKLACE');
    setPurPurity('PE15A');
    setPurGrossKyat(0);
    setPurGrossPae(0);
    setPurGrossYway(0);
    setPurGrossGrams(0);
    setPurGemKyat(0);
    setPurGemPae(0);
    setPurGemYway(0);
    setPurGemGrams(0);
    setPurPaymentMethod('CASH');
    setPurNotes('ကျောက်ချိန် နုတ်ပြီး ဝယ်ဈေးအတိုင်း ရှင်းပေးသည်။');
    setPurManualAmount('');
    setPurBuyPriceInput(getBuyPriceForPurity('PE15A'));
    setPurBuyPriceBahtInput(Number(shopSettings?.thai_gold_baht || 65000));
  };

  const handleCompletePurchase = async () => {
    if (purTotalPayout <= 0) return;

    const newTxn = await createTransaction({
      invoice_no: generateInvoiceNo('PUR'),
      customer_id: '',
      customer_name: purCustomerName,
      customer_phone: purCustomerPhone,
      transaction_type: 'PURCHASE',
      items: [
        {
          id: `item-pur-${Date.now()}`,
          transaction_id: '',
          item_name: purItemName,
          category: purCategory || 'OLD_GOLD',
          weight: { kyat: purGrossKyat, pae: purGrossPae, yway: purGrossYway },
          gemstone_weight: { kyat: purGemKyat, pae: purGemPae, yway: purGemYway },
          net_weight: purNetKpy,
          purity: purPurity,
          gold_price_snapshot: purBuyRateMmk,
          gold_amount: purTotalPayout,
          craftsmanship_fee: 0,
          stone_price: 0,
          subtotal: purTotalPayout,
          item_type: isPurThai ? 'THAI_GOLD' : 'MYANMAR_GOLD',
          thai_weight_unit: isPurThai ? Number(purNetGrams.toFixed(3)) : undefined,
        },
      ],
      gold_price_snapshot: purBuyRateMmk,
      craftsmanship_total: 0,
      stone_total: 0,
      discount_amount: 0,
      tax_amount: 0,
      total_amount: purTotalPayout,
      paid_amount: purTotalPayout,
      remaining_amount: 0,
      payment_method: purPaymentMethod as any,
      notes: isPurThai
        ? `${purNotes} · Baht ${purTotalPayoutBaht} ฿ (MMK→Baht @ ${fxRate})`
        : purNotes,
      add_to_stock: false,
    } as any);

    resetPurchaseForm();
    setSelectedVoucher(newTxn);
  };

  // -------------------------------------------------------------
  // EXCHANGE STATE (အလဲအလှယ်) — voucher no → new item code
  // -------------------------------------------------------------
  const [excVoucherNo, setExcVoucherNo] = useState('');
  const [excReturnLineId, setExcReturnLineId] = useState('');
  const [excNewCode, setExcNewCode] = useState('');
  const [excPaid, setExcPaid] = useState('');
  const [excVoucherError, setExcVoucherError] = useState('');
  const [excNewError, setExcNewError] = useState('');

  type ExcReturnOption = {
    line: TransactionItem;
    inv: InventoryItem;
  };

  type ExcVoucherSource = {
    txn: Transaction;
    saleDate: string;
    customerName: string;
    customerPhone: string;
    invoiceNo: string;
    options: ExcReturnOption[];
  };

  const resolveVoucherForExchange = (rawNo: string): ExcVoucherSource | null => {
    const q = rawNo.trim().toLowerCase();
    if (!q) return null;

    const matches = transactions.filter(
      (t) =>
        (t.transaction_type === 'SALE' || t.transaction_type === 'EXCHANGE') &&
        String(t.invoice_no || '').trim().toLowerCase() === q
    );
    matches.sort((a, b) =>
      String(b.created_at || '').localeCompare(String(a.created_at || ''))
    );
    const txn = matches[0];
    if (!txn) return null;

    const options: ExcReturnOption[] = [];
    for (const line of txn.items || []) {
      if (line.line_role === 'TRADE_IN') continue;
      const inv = line.item_id
        ? inventory.find((i) => i.id === line.item_id)
        : inventory.find(
            (i) =>
              String(i.barcode || '').trim().toLowerCase() ===
              String(line.barcode || '').trim().toLowerCase()
          );
      if (!inv || inv.status !== 'SOLD') continue;
      options.push({ line, inv });
    }

    return {
      txn,
      saleDate: txn.created_at,
      customerName: txn.customer_name || '',
      customerPhone: txn.customer_phone || '',
      invoiceNo: txn.invoice_no || '',
      options,
    };
  };

  const excVoucher = useMemo(() => {
    const q = excVoucherNo.trim();
    if (!q) return null;
    return resolveVoucherForExchange(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [excVoucherNo, inventory, transactions]);

  // Auto-pick sole returnable line; clear if voucher changes
  useEffect(() => {
    if (!excVoucher) {
      setExcReturnLineId('');
      return;
    }
    if (excVoucher.options.length === 1) {
      setExcReturnLineId(excVoucher.options[0].line.id);
      return;
    }
    if (
      excReturnLineId &&
      !excVoucher.options.some((o) => o.line.id === excReturnLineId)
    ) {
      setExcReturnLineId('');
    }
  }, [excVoucher, excReturnLineId]);

  const excSold = useMemo(() => {
    if (!excVoucher || !excReturnLineId) return null;
    const opt = excVoucher.options.find((o) => o.line.id === excReturnLineId);
    if (!opt) return null;
    return {
      inv: opt.inv,
      saleDate: excVoucher.saleDate,
      saleSubtotal: Number(opt.line.subtotal || 0),
      customerName: excVoucher.customerName,
      customerPhone: excVoucher.customerPhone,
      invoiceNo: excVoucher.invoiceNo,
      saleLine: opt.line,
    };
  }, [excVoucher, excReturnLineId]);

  const excDaysSinceSale = excVoucher
    ? calendarDaysSince(excVoucher.saleDate)
    : null;
  /** ဝယ်ပြီး တစ်ရက်ထပ်ကျော် = calendar day diff > 1 */
  const excExpired =
    excDaysSinceSale != null && excDaysSinceSale > 1;

  const excNewItem = useMemo(() => {
    const q = excNewCode.trim().toLowerCase();
    if (!q) return null;
    return (
      inventory.find(
        (i) => i.status === 'IN_STOCK' && i.barcode.trim().toLowerCase() === q
      ) || null
    );
  }, [excNewCode, inventory]);

  const pure16 = goldPrices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 5750000;
  const excNewPrice = excNewItem
    ? estimateSellingPrice({
        purity: excNewItem.purity,
        itemType: excNewItem.item_type,
        netWeight: {
          kyat: excNewItem.net_weight_kyat,
          pae: excNewItem.net_weight_pae,
          yway: excNewItem.net_weight_yway,
        },
        thaiWeightUnit: excNewItem.thai_weight_unit,
        craftsmanshipFee: excNewItem.craftsmanship_fee,
        pricePerKyat16Pe: pure16,
        specificSellPrice: getLivePriceForPurity(excNewItem.purity),
        thaiRatePerKyat: getLivePriceForPurity('THAI_GOLD'),
      })
    : 0;
  const excTradeCredit = excSold ? Math.round(Number(excSold.saleSubtotal || 0)) : 0;
  const excBalance = excNewPrice - excTradeCredit;
  const excNetDue = Math.max(0, excBalance);
  const excRefund = Math.max(0, -excBalance);

  const lookupExcVoucher = () => {
    const q = excVoucherNo.trim();
    setExcVoucherError('');
    setExcNewCode('');
    setExcNewError('');
    setExcReturnLineId('');
    if (!q) {
      setExcVoucherError(language === 'MM' ? 'Voucher No ရိုက်ထည့်ပါ' : 'Enter voucher no');
      return;
    }
    const found = resolveVoucherForExchange(q);
    if (!found) {
      setExcVoucherError(
        language === 'MM'
          ? 'အရောင်း Voucher No မတွေ့ပါ'
          : 'Sale voucher not found'
      );
      return;
    }
    setExcVoucherNo(found.invoiceNo);
    if (found.options.length === 0) {
      setExcVoucherError(
        language === 'MM'
          ? 'ဤ voucher တွင် လဲလှယ်နိုင်သော (SOLD) ပစ္စည်း မရှိပါ'
          : 'No returnable (SOLD) items on this voucher'
      );
    }
  };

  const lookupExcNew = () => {
    const q = excNewCode.trim();
    setExcNewError('');
    if (!q) {
      setExcNewError(language === 'MM' ? 'အသစ် Item Code ရိုက်ထည့်ပါ' : 'Enter new item code');
      return;
    }
    if (excSold && excSold.inv.barcode.trim().toLowerCase() === q.toLowerCase()) {
      setExcNewError(
        language === 'MM'
          ? 'အဟောင်းနဲ့ အသစ် Item Code တူ၍ မရပါ'
          : 'New item code must differ from the returned item'
      );
      return;
    }
    const found = inventory.find(
      (i) => i.status === 'IN_STOCK' && i.barcode.trim().toLowerCase() === q.toLowerCase()
    );
    if (!found) {
      setExcNewError(
        language === 'MM'
          ? 'စတော့ရှိ Item Code မတွေ့ပါ'
          : 'In-stock item code not found'
      );
      return;
    }
    setExcNewCode(found.barcode);
  };

  const resetExchangeForm = () => {
    setExcVoucherNo('');
    setExcReturnLineId('');
    setExcNewCode('');
    setExcPaid('');
    setExcVoucherError('');
    setExcNewError('');
  };

  const handleCompleteExchange = async () => {
    if (!excSold || excExpired) {
      void dialog.alert(
        language === 'MM'
          ? 'လဲလှယ်၍ မရပါ — Voucher / ဝယ်ရက် စစ်ဆေးပါ'
          : 'Exchange not allowed — check voucher / purchase date'
      );
      return;
    }
    if (!excNewItem || excNewPrice <= 0) {
      void dialog.alert(
        language === 'MM' ? 'လဲမည့် အသစ်ပစ္စည်း ရွေးပါ' : 'Select a new stock item'
      );
      return;
    }
    if (excSold.inv.id === excNewItem.id) {
      void dialog.alert(
        language === 'MM' ? 'အဟောင်း/အသစ် တူနေပါသည်' : 'Returned and new items must differ'
      );
      return;
    }

    const paid = excRefund > 0 ? 0 : excPaid !== '' ? Number(excPaid) : excNetDue;
    const sold = excSold.inv;
    const saleLine = excSold.saleLine;

    try {
      const txn = await createTransaction({
        invoice_no: generateInvoiceNo('EXC'),
        customer_id: '',
        customer_name: excSold.customerName || 'ဧည့်သည်',
        customer_phone: excSold.customerPhone,
        transaction_type: 'EXCHANGE',
        items: [
          {
            id: `exc-new-${Date.now()}`,
            transaction_id: '',
            item_id: excNewItem.id,
            barcode: excNewItem.barcode,
            item_name: excNewItem.name_mm || excNewItem.name,
            category: excNewItem.category,
            weight: {
              kyat: excNewItem.weight_kyat,
              pae: excNewItem.weight_pae,
              yway: excNewItem.weight_yway,
            },
            gemstone_weight: {
              kyat: excNewItem.gemstone_weight_kyat,
              pae: excNewItem.gemstone_weight_pae,
              yway: excNewItem.gemstone_weight_yway,
            },
            net_weight: {
              kyat: excNewItem.net_weight_kyat,
              pae: excNewItem.net_weight_pae,
              yway: excNewItem.net_weight_yway,
            },
            purity: excNewItem.purity,
            gold_price_snapshot: getLivePriceForPurity(excNewItem.purity),
            craftsmanship_fee: excNewItem.craftsmanship_fee,
            subtotal: excNewPrice,
            item_type: excNewItem.item_type,
            thai_weight_unit: excNewItem.thai_weight_unit,
            line_role: 'NEW_ITEM',
          } as any,
          {
            id: `exc-trade-${Date.now()}`,
            transaction_id: '',
            item_id: sold.id,
            barcode: sold.barcode,
            item_name: sold.name_mm || sold.name,
            category: sold.category,
            weight: {
              kyat: sold.weight_kyat,
              pae: sold.weight_pae,
              yway: sold.weight_yway,
            },
            gemstone_weight: {
              kyat: sold.gemstone_weight_kyat,
              pae: sold.gemstone_weight_pae,
              yway: sold.gemstone_weight_yway,
            },
            net_weight: {
              kyat: sold.net_weight_kyat,
              pae: sold.net_weight_pae,
              yway: sold.net_weight_yway,
            },
            purity: sold.purity,
            gold_price_snapshot:
              Number(saleLine.gold_price_snapshot || 0) || getBuyPriceForPurity(sold.purity),
            craftsmanship_fee: Number(sold.craftsmanship_fee || 0),
            subtotal: excTradeCredit,
            item_type: sold.item_type,
            thai_weight_unit: sold.thai_weight_unit,
            line_role: 'TRADE_IN',
          } as any,
        ],
        gold_price_snapshot: pure16,
        craftsmanship_total: excNewItem.craftsmanship_fee,
        discount_amount: 0,
        tax_amount: 0,
        total_amount: excNetDue,
        paid_amount: paid,
        remaining_amount: Math.max(0, excNetDue - paid),
        payment_method: 'CASH',
        notes:
          excRefund > 0
            ? `အလဲအလှယ် — voucher ${excSold.invoiceNo} · ပြန်သွင်း ${sold.barcode} · အသစ် ${excNewItem.barcode} · ဧည့်သည်ပြန်ရ ${excRefund} MMK`
            : `အလဲအလှယ် — voucher ${excSold.invoiceNo} · ပြန်သွင်း ${sold.barcode} · အသစ် ${excNewItem.barcode}`,
        related_invoice_no: excSold.invoiceNo,
        add_to_stock: true,
        use_client_total: true,
        refund_amount: excRefund,
      } as any);
      resetExchangeForm();
      setSelectedVoucher(txn);
    } catch (err) {
      await refreshData();
      void dialog.alert(
        err instanceof Error
          ? err.message
          : language === 'MM'
            ? 'အလဲအလှယ် ပြုလုပ်ရာတွင် အမှားအယွင်းဖြစ်ပွားပါသည်'
            : 'Exchange failed'
      );
    }
  };

  // -------------------------------------------------------------
  // SHOP_OUT STATE (ဆိုင်ထုတ်)
  // -------------------------------------------------------------
  const [outCart, setOutCart] = useState<InventoryItem[]>([]);
  const [outSearch, setOutSearch] = useState('');
  const [outNote, setOutNote] = useState('');
  const [outSaving, setOutSaving] = useState(false);

  const outStockItems = useMemo(
    () => inventory.filter((i) => i.status === 'IN_STOCK'),
    [inventory]
  );
  const outFiltered = useMemo(() => {
    const q = outSearch.trim().toLowerCase();
    const taken = new Set(outCart.map((c) => c.id));
    return outStockItems.filter((i) => {
      if (taken.has(i.id)) return false;
      if (!q) return true;
      return (
        i.barcode.toLowerCase().includes(q) ||
        i.name_mm.toLowerCase().includes(q) ||
        i.name.toLowerCase().includes(q)
      );
    });
  }, [outStockItems, outSearch, outCart]);

  const addOutItem = (item: InventoryItem) => {
    setOutCart((prev) => (prev.some((c) => c.id === item.id) ? prev : [...prev, item]));
  };

  const removeOutItem = (id: string) =>
    setOutCart((prev) => prev.filter((c) => c.id !== id));

  const handleCompleteShopOut = async () => {
    if (outCart.length === 0) {
      void dialog.alert(language === 'MM' ? 'ပစ္စည်း ရွေးထည့်ပါ' : 'Add items first');
      return;
    }
    const note = outNote.trim();
    if (!note) {
      void dialog.alert(language === 'MM' ? 'မှတ်ချက် ရေးပါ' : 'Please enter a note');
      return;
    }
    setOutSaving(true);
    try {
      const txn = await createTransaction({
        invoice_no: generateInvoiceNo('OUT'),
        customer_id: '',
        customer_name: 'ဆိုင်ထုတ်',
        customer_phone: '',
        transaction_type: 'SHOP_OUT',
        items: outCart.map((inv) => ({
          id: `out-${inv.id}-${Date.now()}`,
          transaction_id: '',
          item_id: inv.id,
          barcode: inv.barcode,
          item_name: inv.name_mm || inv.name,
          category: inv.category,
          weight: {
            kyat: inv.weight_kyat,
            pae: inv.weight_pae,
            yway: inv.weight_yway,
          },
          gemstone_weight: {
            kyat: inv.gemstone_weight_kyat || 0,
            pae: inv.gemstone_weight_pae || 0,
            yway: inv.gemstone_weight_yway || 0,
          },
          net_weight: {
            kyat: inv.net_weight_kyat,
            pae: inv.net_weight_pae,
            yway: inv.net_weight_yway,
          },
          purity: inv.purity,
          gold_price_snapshot: getLivePriceForPurity(inv.purity),
          gold_amount: 0,
          craftsmanship_fee: 0,
          stone_price: 0,
          subtotal: 0,
          item_type: inv.item_type,
          thai_weight_unit: inv.thai_weight_unit,
          line_role: note,
        })),
        gold_price_snapshot:
          goldPrices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 0,
        craftsmanship_total: 0,
        stone_total: 0,
        discount_amount: 0,
        tax_amount: 0,
        total_amount: 0,
        paid_amount: 0,
        remaining_amount: 0,
        payment_method: 'CASH',
        notes: note,
      } as any);
      setOutCart([]);
      setOutSearch('');
      setOutNote('');
      setSelectedVoucher(txn);
    } catch (err) {
      void dialog.alert(err instanceof Error ? err.message : 'Shop-out failed');
    } finally {
      setOutSaving(false);
    }
  };

  // -------------------------------------------------------------
  // OTHER_IN STATE (အခြားရွှေအဝင်)
  // -------------------------------------------------------------
  const [otherPurity, setOtherPurity] = useState<GoldPurity>('MEELIN');
  const [otherItemName, setOtherItemName] = useState('');
  const [otherGramsInput, setOtherGramsInput] = useState('');
  const [otherNotes, setOtherNotes] = useState('');
  const [otherSaving, setOtherSaving] = useState(false);

  const otherGrams = Number(otherGramsInput) || 0;
  const otherKpy = useMemo(() => {
    return gramsToKpy(otherGrams, kyatToGrams);
  }, [otherGrams, kyatToGrams]);

  const handleCompleteOtherIn = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!otherItemName.trim()) {
      void dialog.alert(
        language === 'MM'
          ? 'ပစ္စည်းဖော်ပြချက် ထည့်သွင်းပေးပါ'
          : 'Please enter item description'
      );
      return;
    }
    if (otherGrams <= 0) {
      void dialog.alert(
        language === 'MM'
          ? 'ဂရမ်ချိန် (Gram) ထည့်သွင်းပေးပါ'
          : 'Please enter valid gram weight'
      );
      return;
    }
    setOtherSaving(true);
    try {
      const invNo = generateInvoiceNo('OTH');
      const itemRole = otherNotes.trim() || 'အခြားရွှေအဝင်';
      const txn = await createTransaction({
        invoice_no: invNo,
        customer_id: selectedCustomer?.id || '',
        customer_name:
          selectedCustomer?.name ||
          (language === 'MM' ? 'အခြားရွှေအဝင်' : 'Other Gold Inflow'),
        customer_phone: selectedCustomer?.phone || '',
        transaction_type: 'OTHER_IN',
        items: [
          {
            id: `oth-${Date.now()}`,
            transaction_id: '',
            item_name: otherItemName.trim(),
            category: 'OLD_GOLD',
            weight: otherKpy,
            gemstone_weight: { kyat: 0, pae: 0, yway: 0 },
            net_weight: otherKpy,
            purity: otherPurity,
            gold_price_snapshot: getLivePriceForPurity(otherPurity),
            gold_amount: 0,
            craftsmanship_fee: 0,
            stone_price: 0,
            subtotal: 0,
            item_type: otherPurity === 'THAI_GOLD' ? 'THAI_GOLD' : 'MYANMAR_GOLD',
            thai_weight_unit: otherGrams > 0 ? otherGrams : undefined,
            line_role: itemRole,
          },
        ],
        gold_price_snapshot: getLivePriceForPurity(otherPurity),
        craftsmanship_total: 0,
        stone_total: 0,
        discount_amount: 0,
        tax_amount: 0,
        total_amount: 0,
        paid_amount: 0,
        remaining_amount: 0,
        payment_method: 'CASH',
        notes: otherNotes.trim(),
      } as any);

      setOtherItemName('');
      setOtherGramsInput('');
      setOtherNotes('');
      clearCustomerDraft();
      setSelectedVoucher(txn);
      void dialog.alert({
        title: language === 'MM' ? 'အောင်မြင်ပါသည်' : 'Success',
        message:
          language === 'MM'
            ? `အခြားရွှေအဝင် ဘောင်ချာ ${invNo} စာရင်းသွင်းပြီးပါပြီ`
            : `Other gold inflow recorded: ${invNo}`,
        variant: 'success',
      });
    } catch (err) {
      void dialog.alert(
        err instanceof Error ? err.message : 'Recording other gold inflow failed'
      );
    } finally {
      setOtherSaving(false);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      <div className="flex items-center justify-between bg-white dark:bg-[#1A1A1A] p-3 sm:p-4 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-xs">
        {showModeTabs ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveSubTab('SALE')}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center space-x-1.5 ${
                activeSubTab === 'SALE'
                  ? 'bg-gradient-to-r from-[#D4AF37] to-[#C5A059] text-white shadow-xs'
                  : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              <ShoppingBag className="w-4 h-4" />
              <span>{language === 'MM' ? 'အရောင်းဘောင်ချာ' : 'Sales'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('PURCHASE')}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center space-x-1.5 ${
                activeSubTab === 'PURCHASE'
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs'
                  : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              <ArrowDownLeft className="w-4 h-4" />
              <span>{language === 'MM' ? 'အဝယ်ဘောင်ချာ' : 'Purchase'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('EXCHANGE')}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center space-x-1.5 ${
                activeSubTab === 'EXCHANGE'
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-xs'
                  : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              <ArrowLeftRight className="w-4 h-4" />
              <span>{language === 'MM' ? 'အလဲအလှယ်' : 'Exchange'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('SHOP_OUT')}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center space-x-1.5 ${
                activeSubTab === 'SHOP_OUT'
                  ? 'bg-gradient-to-r from-rose-600 to-orange-600 text-white shadow-xs'
                  : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              <PackageMinus className="w-4 h-4" />
              <span>{language === 'MM' ? 'ဆိုင်ထုတ်' : 'Shop Out'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('OTHER_IN')}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center space-x-1.5 ${
                activeSubTab === 'OTHER_IN'
                  ? 'bg-gradient-to-r from-amber-600 to-yellow-600 text-white shadow-xs'
                  : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              <PackagePlus className="w-4 h-4" />
              <span>{language === 'MM' ? 'အခြားရွှေအဝင်' : 'Other Inflow'}</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {activeSubTab === 'SALE' && <ShoppingBag className="w-5 h-5 text-[#D4AF37]" />}
            {activeSubTab === 'PURCHASE' && <ArrowDownLeft className="w-5 h-5 text-blue-600" />}
            {activeSubTab === 'EXCHANGE' && <ArrowLeftRight className="w-5 h-5 text-emerald-600" />}
            {activeSubTab === 'SHOP_OUT' && <PackageMinus className="w-5 h-5 text-rose-600" />}
            {activeSubTab === 'OTHER_IN' && <PackagePlus className="w-5 h-5 text-amber-600" />}
            <h2 className="text-base font-bold text-gray-900 dark:text-white">
              {activeSubTab === 'SALE'
                ? language === 'MM'
                  ? 'အရောင်းဘောင်ချာ'
                  : 'Sales Voucher'
                : activeSubTab === 'PURCHASE'
                  ? language === 'MM'
                    ? 'အဝယ်ဘောင်ချာ'
                    : 'Purchase Voucher'
                  : activeSubTab === 'EXCHANGE'
                    ? language === 'MM'
                      ? 'အလဲအလှယ်'
                      : 'Exchange'
                    : activeSubTab === 'SHOP_OUT'
                      ? language === 'MM'
                        ? 'ဆိုင်ထုတ်'
                        : 'Shop Out'
                      : language === 'MM'
                        ? 'အခြားရွှေအဝင်'
                        : 'Other Gold Inflow'}
            </h2>
          </div>
        )}
        <div className="hidden sm:flex items-center space-x-2 text-xs font-semibold text-[#B8860B] dark:text-[#E5C158] bg-amber-50 dark:bg-amber-950/30 px-3 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/40">
          <Sparkles className="w-3.5 h-3.5" />
          <span>{language === 'MM' ? 'ပေါက်ဈေး အလိုအလျောက်ချိတ်ဆက်ပြီး' : 'Live rates linked'}</span>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* 1. SALES TAB — inventory-only selection + checkout */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'SALE' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 min-h-[70vh]">
          {/* LEFT — wide inventory picker */}
          <section className="xl:col-span-8 flex flex-col rounded-2xl bg-white dark:bg-[#1A1A1A] border border-gray-200 dark:border-gray-800 shadow-xs overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Barcode className="w-5 h-5 text-[#D4AF37] shrink-0" />
                <div className="min-w-0">
                  <h3 className="font-bold text-sm text-gray-900 dark:text-white">
                    {language === 'MM' ? 'ဆိုင်ရှိ ရွှေထည် ရွေးချယ်ရန်' : 'Select Stock Items'}
                  </h3>
                  <p className="text-[11px] text-gray-500">
                    {language === 'MM'
                      ? 'စတော့ရှိ ပစ္စည်းများသာ — ဘားကုဒ် / အမည်ဖြင့် ရှာဖွေပါ'
                      : 'In-stock only — search by barcode or name'}
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-[#FAF8F2] dark:bg-[#201D17] text-[#996515] dark:text-amber-300 border border-[#D4AF37]/25">
                {inStockItems.length} {language === 'MM' ? 'ထည်' : 'in stock'}
              </span>
            </div>

            <div className="px-4 sm:px-5 py-3 space-y-3 border-b border-gray-100 dark:border-gray-900">
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={inventorySearch}
                    onChange={(e) => setInventorySearch(normalizeBarcode(e.target.value))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleScanBarcode();
                      }
                    }}
                    placeholder={
                      language === 'MM'
                        ? 'ဘားကုဒ် စကင် / အမည် ရိုက်ပြီး Enter…'
                        : 'Scan barcode / type name + Enter…'
                    }
                    className="w-full pl-10 pr-28 py-2.5 text-sm rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#121212] dark:text-white font-medium focus:ring-2 focus:ring-[#D4AF37] focus:outline-hidden"
                  />
                  <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1 pointer-events-none">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                      <Barcode className="w-3.5 h-3.5" />
                      Scanner Ready
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex rounded-xl border border-gray-200 dark:border-gray-700 p-0.5">
                    <button
                      type="button"
                      onClick={() => setStockView('grid')}
                      className={`p-2 rounded-lg ${stockView === 'grid' ? 'bg-[#D4AF37] text-white' : 'text-gray-500'}`}
                      title="Grid"
                    >
                      <LayoutGrid className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setStockView('list')}
                      className={`p-2 rounded-lg ${stockView === 'list' ? 'bg-[#D4AF37] text-white' : 'text-gray-500'}`}
                      title="List"
                    >
                      <List className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {stockFilterChips.map((chip) => {
                  const active = stockCategory === chip.id;
                  const count =
                    chip.id === 'THAI_GOLD'
                      ? inStockItems.filter(isThaiItem).length
                      : inStockItems.filter((i) => !isThaiItem(i)).length;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => {
                        setStockCategory(chip.id);
                        if (chip.id === 'MYANMAR_GOLD') {
                          // မြန်မာရွှေ — MMK သာ၊ Baht ရွေးခွင့် မလို
                          if (thaiSaleCurrency === 'BAHT') applyThaiSaleCurrency('MMK');
                          else setThaiSaleCurrency('MMK');
                        }
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                        active
                          ? chip.id === 'THAI_GOLD'
                            ? 'bg-blue-600 text-white border-blue-700'
                            : 'bg-[#D4AF37] text-white border-transparent'
                          : 'bg-white dark:bg-[#121212] border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300'
                      }`}
                    >
                      {language === 'MM' ? chip.labelMM : chip.labelEN}
                      <span className={`ml-1 ${active ? 'opacity-80' : 'text-gray-400'}`}>{count}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-gray-500">
                {stockItemCount} {language === 'MM' ? 'ခု' : 'items'}
                {cartItems.length > 0
                  ? ` · ${cartItems.length} ${language === 'MM' ? 'ဘောင်ချာထဲ' : 'in cart'}`
                  : ''}
              </p>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 max-h-[62vh]">
              {stockItemCount === 0 ? (
                <div className="h-40 flex items-center justify-center text-sm text-gray-400">
                  {language === 'MM' ? 'ပစ္စည်းမတွေ့ပါ' : 'No stock items found'}
                </div>
              ) : (
                <div className="space-y-5">
                  {stockGrouped.map((group) => (
                    <div key={group.key}>
                      {group.label && (
                        <div className="sticky top-0 z-10 mb-2 flex items-center gap-2 bg-white/95 dark:bg-[#1A1A1A]/95 backdrop-blur py-1.5">
                          <span
                            className={`text-[11px] font-extrabold tracking-wide px-2 py-0.5 rounded-md ${
                              group.key === 'THAI_GOLD'
                                ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                                : 'bg-[#D4AF37]/15 text-[#996515] dark:text-amber-300'
                            }`}
                          >
                            {group.label}
                          </span>
                          <span className="text-[10px] text-gray-400">
                            {group.items.length} {language === 'MM' ? 'ခု' : 'pcs'}
                          </span>
                          <div className="flex-1 h-px bg-gray-200 dark:bg-gray-800" />
                        </div>
                      )}
                      {stockView === 'grid' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          {group.items.map((item) => {
                            const inCart = cartIds.has(item.id);
                            return (
                              <button
                                key={item.id}
                                type="button"
                                disabled={inCart}
                                onClick={() => addItemFromInventory(item.id)}
                                className={`text-left rounded-2xl border p-3.5 transition ${
                                  inCart
                                    ? 'border-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/20 opacity-70'
                                    : 'border-gray-200 dark:border-gray-800 bg-[#FAF8F2]/50 dark:bg-[#141414] hover:border-[#D4AF37]/50 hover:shadow-sm'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2 mb-2">
                                  <span className="font-mono text-[10px] font-bold text-gray-500 truncate">
                                    {item.barcode}
                                  </span>
                                  {inCart ? (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                      <Check className="w-3 h-3" />
                                      CART
                                    </span>
                                  ) : (
                                    <Plus className="w-4 h-4 text-[#D4AF37]" />
                                  )}
                                </div>
                                <div className="text-sm font-bold text-gray-900 dark:text-white leading-snug line-clamp-2">
                                  {item.name_mm || item.name}
                                </div>
                                <div className="mt-1.5 text-[11px] text-gray-500 space-y-0.5">
                                  <div>
                                    {isThaiItem(item)
                                      ? language === 'MM'
                                        ? 'ထိုင်းရွှေ'
                                        : 'Thai Gold'
                                      : item.category}{' '}
                                    · {getPurityLabel(item.purity)}
                                  </div>
                                  <div className="font-mono font-semibold text-gray-700 dark:text-gray-300">
                                    {isThaiItem(item) && item.thai_weight_unit
                                      ? `${item.thai_weight_unit} g`
                                      : formatKPYMyanmar({
                                          kyat: item.net_weight_kyat,
                                          pae: item.net_weight_pae,
                                          yway: item.net_weight_yway,
                                        })}
                                  </div>
                                  <div className="font-mono font-bold text-[#996515] dark:text-amber-300">
                                    {isThaiItem(item) ? (
                                      (() => {
                                        const p = thaiDisplayPrices(item, shopSettings);
                                        return (
                                          <span className="block space-y-0.5">
                                            <span className="block">{formatMMK(p.mmk)}</span>
                                            <span className="block text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                                              {formatBaht(p.baht)}
                                            </span>
                                          </span>
                                        );
                                      })()
                                    ) : (
                                      formatMMK(item.selling_price_estimated)
                                    )}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {group.items.map((item) => {
                            const inCart = cartIds.has(item.id);
                            return (
                              <button
                                key={item.id}
                                type="button"
                                disabled={inCart}
                                onClick={() => addItemFromInventory(item.id)}
                                className={`w-full text-left rounded-xl border px-3 py-2.5 flex items-center gap-3 transition ${
                                  inCart
                                    ? 'border-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/20 opacity-70'
                                    : 'border-gray-200 dark:border-gray-800 hover:border-[#D4AF37]/40'
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-[10px] font-bold text-gray-500 shrink-0">
                                      {item.barcode}
                                    </span>
                                    <span className="text-sm font-bold text-gray-900 dark:text-white truncate">
                                      {item.name_mm || item.name}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-gray-500 mt-0.5">
                                    {isThaiItem(item)
                                      ? language === 'MM'
                                        ? 'ထိုင်းရွှေ'
                                        : 'Thai Gold'
                                      : item.category}{' '}
                                    · {getPurityLabel(item.purity)} ·{' '}
                                    {isThaiItem(item) && item.thai_weight_unit
                                      ? `${item.thai_weight_unit} g`
                                      : formatKPYMyanmar({
                                          kyat: item.net_weight_kyat,
                                          pae: item.net_weight_pae,
                                          yway: item.net_weight_yway,
                                        })}
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="font-mono text-xs font-bold text-[#996515] dark:text-amber-300">
                                    {isThaiItem(item) ? (
                                      (() => {
                                        const p = thaiDisplayPrices(item, shopSettings);
                                        return (
                                          <>
                                            <div>{formatMMK(p.mmk)}</div>
                                            <div className="text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                                              {formatBaht(p.baht)}
                                            </div>
                                          </>
                                        );
                                      })()
                                    ) : (
                                      formatMMK(item.selling_price_estimated)
                                    )}
                                  </div>
                                  {inCart ? (
                                    <span className="text-[10px] font-bold text-emerald-600">CART</span>
                                  ) : (
                                    <Plus className="w-4 h-4 text-[#D4AF37] ml-auto" />
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* RIGHT — cart & checkout */}
          <section className="xl:col-span-4 flex flex-col rounded-2xl bg-white dark:bg-[#1A1A1A] border border-gray-200 dark:border-gray-800 shadow-xs overflow-hidden xl:sticky xl:top-20 xl:self-start max-h-[85vh]">
            <div className="px-4 py-3.5 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
              <h3 className="font-bold text-sm text-gray-900 dark:text-white flex items-center gap-2">
                <ReceiptText className="w-4 h-4 text-[#D4AF37]" />
                {language === 'MM' ? 'ဘောင်ချာ / ငွေရှင်း' : 'Invoice & Checkout'}
              </h3>
              <span className="font-mono text-xs font-bold text-[#D4AF37]">
                {cartItems.length} {language === 'MM' ? 'ထည်' : 'items'}
              </span>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto flex-1">
              <div className="p-3 rounded-xl bg-[#FAF8F2] dark:bg-[#141414] border border-gray-200 dark:border-gray-800 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-700 dark:text-gray-300">
                    {language === 'MM' ? 'ဖောက်သည်' : 'Customer'}
                  </span>
                  {(selectedCustomer || draftCustomerName) && (
                    <button
                      type="button"
                      onClick={clearCustomerDraft}
                      className="text-[11px] text-gray-500 underline font-semibold"
                    >
                      {language === 'MM' ? 'ရှင်းမည်' : 'Clear'}
                    </button>
                  )}
                </div>
                <CustomerSearchSelect
                  customers={customers}
                  value={selectedCustomer}
                  onChange={(c) => {
                    if (c) setSelectedCustomer(c);
                    else clearCustomerDraft();
                  }}
                  language={language}
                />
                <p className="text-[10px] text-gray-500">
                  {language === 'MM'
                    ? 'ရှိပြီးသားကို ရှာရွေးပါ — သို့မဟုတ် အောက်က အကွက်များဖြင့် အသစ်ထည့်ပါ'
                    : 'Search existing, or fill fields below for a new customer'}
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  <input
                    value={draftCustomerName}
                    onChange={(e) => {
                      setDraftCustomerName(e.target.value);
                      if (selectedCustomer) setSelectedCustomer(null);
                    }}
                    placeholder={language === 'MM' ? 'အမည် *' : 'Name *'}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]"
                  />
                  <input
                    value={draftCustomerNrc}
                    onChange={(e) => {
                      setDraftCustomerNrc(e.target.value);
                      if (selectedCustomer) setSelectedCustomer(null);
                    }}
                    placeholder={language === 'MM' ? 'NRC / မှတ်ပုံတင်' : 'NRC'}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A] font-mono"
                  />
                  <input
                    value={draftCustomerPhone}
                    onChange={(e) => {
                      setDraftCustomerPhone(e.target.value);
                      if (selectedCustomer) setSelectedCustomer(null);
                    }}
                    placeholder={language === 'MM' ? 'ဖုန်း' : 'Phone'}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A] font-mono"
                  />
                  <input
                    value={draftCustomerAddress}
                    onChange={(e) => {
                      setDraftCustomerAddress(e.target.value);
                      if (selectedCustomer) setSelectedCustomer(null);
                    }}
                    placeholder={language === 'MM' ? 'နေရပ်လိပ်စာ' : 'Address'}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]"
                  />
                </div>
                {savingCustomer && (
                  <p className="text-[10px] text-[#996515]">
                    {language === 'MM' ? 'ဖောက်သည် သိမ်းနေသည်…' : 'Saving customer…'}
                  </p>
                )}
              </div>

              {showThaiCurrencyToggle && (
                <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/20 space-y-2">
                  <div className="text-[11px] font-bold text-blue-800 dark:text-blue-300">
                    {language === 'MM' ? 'ထိုင်းရွှေ ငွေကြေး' : 'Thai gold currency'}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => applyThaiSaleCurrency('MMK')}
                      className={`py-2 rounded-lg text-xs font-extrabold border transition ${
                        thaiSaleCurrency === 'MMK'
                          ? 'bg-[#D4AF37] text-white border-[#C5A059]'
                          : 'bg-white dark:bg-[#121212] border-gray-200 dark:border-gray-700 text-gray-600'
                      }`}
                    >
                      MMK
                    </button>
                    <button
                      type="button"
                      onClick={() => applyThaiSaleCurrency('BAHT')}
                      className={`py-2 rounded-lg text-xs font-extrabold border transition ${
                        thaiSaleCurrency === 'BAHT'
                          ? 'bg-blue-600 text-white border-blue-700'
                          : 'bg-white dark:bg-[#121212] border-gray-200 dark:border-gray-700 text-gray-600'
                      }`}
                    >
                      Baht (฿)
                    </button>
                  </div>
                  <p className="text-[10px] text-blue-700/80 dark:text-blue-300/80">
                    {thaiSaleCurrency === 'BAHT'
                      ? language === 'MM'
                        ? 'Baht ဖြင့် တွက်ချက် / ပြသမည်'
                        : 'Prices calculated & shown in Baht'
                      : language === 'MM'
                        ? 'Header FX ဖော်မြူလာဖြင့် MMK တွက်မည်'
                        : 'MMK via Header FX formula (rate/100000)'}
                  </p>
                </div>
              )}

              <div className="rounded-xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-900 max-h-40 overflow-y-auto">
                {cartItems.length === 0 ? (
                  <div className="py-6 text-center text-xs text-gray-400 px-3">
                    {language === 'MM'
                      ? 'ဘယ်ဘက်မှ စတော့ပစ္စည်း ရွေးထည့်ပါ'
                      : 'Select stock items from the left'}
                  </div>
                ) : (
                  cartItems.map((item) => (
                    <div
                      key={item.id}
                      className="px-3 py-2 flex items-center gap-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-gray-900 dark:text-white truncate">
                          {item.item_name}
                        </div>
                        <div className="text-[11px] text-gray-500">
                          {item.item_type === 'THAI_GOLD' && item.thai_weight_unit
                            ? `${Number(item.thai_weight_unit).toFixed(3)} g`
                            : `${kpyToGrams(item.net_weight, kyatToGrams).toFixed(3)} g`}
                          {' · '}
                          {item.item_type === 'THAI_GOLD' ? 'Thai' : 'MM'}
                        </div>
                      </div>
                      <div className="font-mono font-bold text-gray-900 dark:text-amber-300 shrink-0">
                        {formatSaleMoney(item.subtotal)}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeCartItem(item.id)}
                        className="text-gray-400 hover:text-rose-600 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2 text-xs pt-1">
                <div className="rounded-xl border border-gray-200 dark:border-gray-800 px-2.5 py-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                  <div className="text-gray-500">Type / Qty</div>
                  <div className="text-right font-bold">
                    {cartItems.length} pcs
                    {Object.keys(thaiQtyByGram).length > 0 && (
                      <span className="block font-normal text-gray-500">
                        Thai:{' '}
                        {Object.entries(thaiQtyByGram)
                          .map(([g, q]) => `${g}g×${q}`)
                          .join(', ')}
                      </span>
                    )}
                  </div>
                  <div className="text-gray-500">{language === 'MM' ? 'Gram စုစုပေါင်း' : 'Total grams'}</div>
                  <div className="text-right font-mono font-bold">{totalCartGrams.toFixed(3)} g</div>
                  <div className="text-gray-500">{language === 'MM' ? 'ငွေစုစုပေါင်း' : 'Total amount'}</div>
                  <div className="text-right font-mono font-bold">{formatSaleMoney(totalSaleAmount)}</div>
                </div>
                {/* Voucher-style calculation table */}
                <div className="rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="bg-[#FAF8F2] dark:bg-[#1E1B15] text-gray-600 dark:text-gray-300">
                        <th className="text-left px-2 py-1.5 font-semibold">
                          {language === 'MM' ? 'အကြောင်းအရာ' : 'Line'}
                        </th>
                        <th className="text-right px-2 py-1.5 font-semibold">
                          {language === 'MM' ? 'gramချိန်' : 'Weight'}
                        </th>
                        <th className="text-right px-2 py-1.5 font-semibold">
                          {language === 'MM' ? 'သင့်ငွေ' : 'Amount'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-900">
                      <tr>
                        <td className="px-2 py-1.5 text-gray-600">
                          {language === 'MM' ? 'ရွှေချိန်တန်ဖိုး' : 'Gold value'}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-gray-700 dark:text-gray-200">
                          {totalCartGrams.toFixed(3)} g
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono font-bold">
                          {formatSaleMoney(totalGoldAmount)}
                        </td>
                      </tr>
                      <tr>
                        <td className="px-2 py-1.5 text-gray-600">
                          {language === 'MM' ? 'လက်ခ' : 'Craft fee'}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-gray-400">—</td>
                        <td className="px-2 py-1.5 text-right font-mono font-bold">
                          {formatSaleMoney(totalCraftsmanshipCart)}
                        </td>
                      </tr>
                      {!thaiSaleMode && (
                        <>
                          <tr>
                            <td className="px-2 py-1.5 text-gray-600">
                              {language === 'MM' ? 'ကျောက်ဖိုး' : 'Stone price'}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-gray-700 dark:text-gray-200">
                              {totalGemGrams.toFixed(3)} g
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono font-bold">
                              {formatSaleMoney(totalStoneCart)}
                            </td>
                          </tr>
                          <tr>
                            <td className="px-2 py-1.5 text-gray-600">
                              {language === 'MM' ? 'အလျော့တွက်' : 'Wastage'}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-gray-700 dark:text-gray-200">
                              {totalWastageYway.toFixed(2)}{' '}
                              {language === 'MM' ? 'ရွေး' : 'yway'}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono font-bold">
                              {formatSaleMoney(totalWastageCart)}
                            </td>
                          </tr>
                        </>
                      )}
                      <tr>
                        <td className="px-2 py-1.5 text-gray-600">
                          {language === 'MM' ? 'လျော့ငွေ' : 'Discount'}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-gray-400">—</td>
                        <td className="px-2 py-1.5 text-right">
                          <NumberInput
                            min={0}
                            step={saleInBaht ? 1 : 5000}
                            value={discountAmount}
                            onChange={(v) => setDiscountAmount(Math.max(0, v))}
                            className="w-24 ml-auto block px-2 py-1 text-right font-mono text-xs rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#121212]"
                          />
                        </td>
                      </tr>
                      <tr className="bg-amber-50/60 dark:bg-amber-950/20">
                        <td className="px-2 py-2 font-extrabold text-gray-900 dark:text-amber-300">
                          {language === 'MM' ? 'ကျသင့်ငွေ' : 'Net payable'}
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-extrabold text-gray-900 dark:text-amber-300">
                          {totalCartGrams.toFixed(3)} g
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-extrabold text-gray-900 dark:text-amber-300">
                          {formatSaleMoney(totalSaleAmount)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-gray-500 mb-1">
                    {language === 'MM' ? 'ငွေပေးချေမှု' : 'Payment'}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                    {(['CASH', 'KPAY', 'WAVEPAY', 'BANK_TRANSFER', 'CARD'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPaymentMethod(m)}
                        className={`py-1.5 rounded-lg font-bold border ${
                          paymentMethod === m
                            ? 'bg-[#D4AF37] text-white border-[#C5A059]'
                            : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-gray-500 mb-0.5">
                      {language === 'MM' ? 'လက်ခံငွေ' : 'Paid'}
                    </label>
                    <input
                      type="number"
                      placeholder={String(totalSaleAmount)}
                      value={amountPaidInput}
                      onChange={(e) => setAmountPaidInput(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs font-mono font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#121212]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-gray-500 mb-0.5">
                      {language === 'MM' ? 'ကျန်ငွေ' : 'Balance'}
                    </label>
                    <div className="px-2 py-1.5 text-xs font-mono font-bold rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/20 text-rose-700 dark:text-rose-300">
                      {formatSaleMoney(remainingCreditAmount)}
                    </div>
                  </div>
                </div>

                {remainingCreditAmount > 0 && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold">
                    {language === 'MM'
                      ? 'လက်ငင်းငွေရှင်းသာ — ကျသင့်ငွေ အပြည့် လက်ခံငွေ ထည့်ပါ (အရစ်ကျ / အကြွေး မရပါ)'
                      : 'Cash sale only — enter full payment (no installment / credit)'}
                  </p>
                )}

                <textarea
                  value={saleNotes}
                  onChange={(e) => setSaleNotes(e.target.value)}
                  rows={2}
                  placeholder={language === 'MM' ? 'မှတ်ချက် (optional)' : 'Notes (optional)'}
                  className="w-full px-2.5 py-2 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212]"
                />
              </div>
            </div>

            <div className="p-4 border-t border-gray-200 dark:border-gray-800">
              <button
                type="button"
                onClick={() => void handleCompleteSale()}
                disabled={cartItems.length === 0 || completingSale || savingCustomer}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-[#D4AF37] via-[#C5A059] to-[#996515] disabled:opacity-60 text-white text-sm font-bold shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
              >
                {completingSale || savingCustomer ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {language === 'MM' ? 'ဘောင်ချာ ထုတ်နေသည်...' : 'Completing sale...'}
                    </span>
                  </>
                ) : (
                  <>
                    <Printer className="w-4 h-4" />
                    <span>
                      {language === 'MM' ? 'အရောင်းပြီးစီး / ဘောင်ချာ' : 'Complete Sale & Print'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 5. OTHER_IN — အခြားရွှေအဝင် */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'OTHER_IN' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 min-h-[60vh]">
          {/* Main Input Form */}
          <section className="xl:col-span-7 flex flex-col rounded-2xl bg-white dark:bg-[#1A1A1A] border border-gray-200 dark:border-gray-800 shadow-xs p-4 sm:p-6 space-y-5">
            <div className="flex items-center gap-2.5 pb-3 border-b border-gray-100 dark:border-gray-800">
              <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center font-bold">
                <PackagePlus className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                  {language === 'MM' ? 'အခြားရွှေအဝင် စာရင်းသွင်းခြင်း' : 'Record Other Gold Inflow'}
                </h3>
                <p className="text-xs text-gray-500">
                  {language === 'MM'
                    ? 'ရွှေအမျိုးအစား၊ ပစ္စည်းဖော်ပြချက်၊ ဂရမ်ချိန် (ကျပ်၊ ပဲ၊ ရွေး အလိုအလျောက်တွက်ချက်မှု) နှင့် မှတ်ချက်'
                    : 'Purity, item description, gram weight with auto KPY conversion, and notes'}
                </p>
              </div>
            </div>

            {/* 1. ရွှေအမျိုးအစား (Gold Purity / Category) */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                <span>{language === 'MM' ? '၁။ ရွှေအမျိုးအစား / ရွှေရည်' : '1. Gold Purity / Category'}</span>
                <span className="text-rose-500">*</span>
              </label>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {Object.entries(PURITY_LABELS).map(([k, v]) => {
                  const isSel = otherPurity === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setOtherPurity(k as GoldPurity)}
                      className={`px-2.5 py-2 rounded-xl text-xs font-bold border transition text-center ${
                        isSel
                          ? 'bg-amber-600 border-amber-600 text-white shadow-xs'
                          : 'bg-gray-50 dark:bg-[#141414] border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-300 hover:border-amber-400'
                      }`}
                    >
                      <div>{language === 'MM' ? v.mm : v.en}</div>
                      <div className="text-[10px] font-mono opacity-75">{v.code}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. ပစ္စည်းဖော်ပြချက် (Item Description) */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                <span>{language === 'MM' ? '၂။ ပစ္စည်းဖော်ပြချက်' : '2. Item Description'}</span>
                <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={otherItemName}
                onChange={(e) => setOtherItemName(e.target.value)}
                placeholder={
                  language === 'MM'
                    ? 'ဥပမာ - လက်ကောက်ဟောင်း၊ ရွှေတုံး၊ ရွှေစ၊ ဆွဲကြိုးအကျိုး စသည်…'
                    : 'e.g. Old bracelet, gold bar, scrap, broken necklace…'
                }
                className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#121212] dark:text-white focus:ring-2 focus:ring-amber-500 focus:outline-hidden font-medium"
              />
            </div>

            {/* 3. ဂရမ်ချိန် (Gram Weight) with Live Auto-Conversion to ကျပ်၊ ပဲ၊ ရွေး */}
            <div className="space-y-2 p-3.5 rounded-2xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/50">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                  <span>{language === 'MM' ? '၃။ ဂရမ်ချိန် (Gram)' : '3. Weight in Grams'}</span>
                  <span className="text-rose-500">*</span>
                </label>
                <span className="text-[10px] font-mono text-amber-800 dark:text-amber-400">
                  (၁ ကျပ် = {kyatToGrams} g)
                </span>
              </div>

              <div className="relative">
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={otherGramsInput}
                  onChange={(e) => setOtherGramsInput(e.target.value)}
                  placeholder="0.000"
                  className="w-full pl-3 pr-8 py-2.5 text-base font-mono font-bold rounded-xl border border-amber-300 dark:border-amber-800 bg-white dark:bg-[#121212] dark:text-white focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-500 font-mono">
                  g
                </span>
              </div>

              {/* Converted KPY Banner */}
              <div className="mt-2 pt-2 border-t border-amber-200/60 dark:border-amber-900/40">
                <div className="text-[11px] font-bold text-amber-900 dark:text-amber-300 mb-1.5">
                  {language === 'MM' ? 'အလိုအလျောက် ပြောင်းလဲပြီး (ကျပ်၊ ပဲ၊ ရွေး):' : 'Auto-Converted (Kyat, Pae, Yway):'}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2 rounded-xl bg-white dark:bg-[#141414] border border-amber-200 dark:border-amber-900/60 text-center">
                    <span className="text-[10px] text-gray-500 block">{language === 'MM' ? 'ကျပ်' : 'Kyat'}</span>
                    <span className="text-sm font-extrabold font-mono text-amber-800 dark:text-amber-300">
                      {otherKpy.kyat}
                    </span>
                  </div>
                  <div className="p-2 rounded-xl bg-white dark:bg-[#141414] border border-amber-200 dark:border-amber-900/60 text-center">
                    <span className="text-[10px] text-gray-500 block">{language === 'MM' ? 'ပဲ' : 'Pae'}</span>
                    <span className="text-sm font-extrabold font-mono text-amber-800 dark:text-amber-300">
                      {otherKpy.pae}
                    </span>
                  </div>
                  <div className="p-2 rounded-xl bg-white dark:bg-[#141414] border border-amber-200 dark:border-amber-900/60 text-center">
                    <span className="text-[10px] text-gray-500 block">{language === 'MM' ? 'ရွေး' : 'Yway'}</span>
                    <span className="text-sm font-extrabold font-mono text-amber-800 dark:text-amber-300">
                      {otherKpy.yway.toFixed(2)}
                    </span>
                  </div>
                </div>
                <div className="mt-2 text-center text-xs font-bold font-mono text-amber-900 dark:text-amber-200 bg-white/70 dark:bg-black/20 py-1.5 px-3 rounded-lg border border-amber-200/50">
                  {formatKPYMyanmar(otherKpy)}
                </div>
              </div>
            </div>

            {/* 4. မှတ်ချက် (Notes) */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-gray-700 dark:text-gray-300">
                {language === 'MM' ? '၄။ မှတ်ချက်' : '4. Notes / Remarks'}
              </label>
              <textarea
                value={otherNotes}
                onChange={(e) => setOtherNotes(e.target.value)}
                rows={2}
                placeholder={
                  language === 'MM'
                    ? 'အကြောင်းအရာ သို့မဟုတ် အသေးစိတ်မှတ်ချက် ရေးရန်…'
                    : 'Enter details or remarks…'
                }
                className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#121212] dark:text-white resize-none focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
              />
            </div>

            {/* 5. ပေးသွင်းသူ / ဖောက်သည် (Optional) */}
            <div className="space-y-1.5 pt-1 border-t border-gray-100 dark:border-gray-800">
              <label className="text-xs font-semibold text-gray-600 dark:text-gray-400">
                {language === 'MM' ? '၅။ ပေးသွင်းသူ / ဖောက်သည် (ရွေးချယ်ရန် - မထည့်လည်းရ)' : '5. Customer / Source (Optional)'}
              </label>
              <CustomerSearchSelect
                customers={customers}
                value={selectedCustomer}
                onChange={(c) => {
                  if (c) setSelectedCustomer(c);
                  else clearCustomerDraft();
                }}
                language={language}
              />
            </div>

            {/* Submit Action */}
            <div className="pt-2">
              <button
                type="button"
                onClick={() => void handleCompleteOtherIn()}
                disabled={otherSaving || !otherItemName.trim() || otherGrams <= 0}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-600 to-yellow-600 hover:from-amber-700 hover:to-yellow-700 disabled:opacity-40 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition"
              >
                <PackagePlus className="w-4 h-4" />
                {otherSaving
                  ? language === 'MM'
                    ? 'စာရင်းသွင်းနေသည်…'
                    : 'Recording…'
                  : language === 'MM'
                    ? 'အခြားရွှေအဝင် သိမ်းဆည်းပြီး ဘောင်ချာထုတ်မည်'
                    : 'Save & Generate Voucher'}
              </button>
            </div>
          </section>

          {/* Right Column: Live Summary / Preview Card */}
          <section className="xl:col-span-5 flex flex-col rounded-2xl bg-white dark:bg-[#1A1A1A] border border-gray-200 dark:border-gray-800 shadow-xs p-4 sm:p-5 h-fit space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800">
              <span className="text-xs font-bold text-gray-900 dark:text-white uppercase tracking-wider">
                {language === 'MM' ? 'ဘောင်ချာ အကြမ်း ပြသမှု' : 'Inflow Voucher Preview'}
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 font-bold">
                OTH-PREVIEW
              </span>
            </div>

            <div className="p-4 rounded-xl bg-amber-50/40 dark:bg-[#141414] border border-amber-200/60 dark:border-gray-800 space-y-3 text-xs">
              <div className="flex justify-between items-center text-gray-500">
                <span>{language === 'MM' ? 'ဘောင်ချာအမျိုးအစား:' : 'Voucher Type:'}</span>
                <span className="font-bold text-amber-700 dark:text-amber-400">
                  {language === 'MM' ? 'အခြားရွှေအဝင်' : 'Other Gold Inflow'}
                </span>
              </div>
              <div className="flex justify-between items-center text-gray-500">
                <span>{language === 'MM' ? 'ရွှေအမျိုးအစား:' : 'Gold Purity:'}</span>
                <span className="font-bold text-gray-900 dark:text-white">
                  {PURITY_LABELS[otherPurity]?.mm || otherPurity}
                </span>
              </div>
              <div className="flex justify-between items-start text-gray-500">
                <span>{language === 'MM' ? 'ပစ္စည်းဖော်ပြချက်:' : 'Description:'}</span>
                <span className="font-bold text-gray-900 dark:text-white text-right max-w-[200px] break-words">
                  {otherItemName || '—'}
                </span>
              </div>
              <div className="flex justify-between items-center text-gray-500">
                <span>{language === 'MM' ? 'ဂရမ်ချိန်:' : 'Gram Weight:'}</span>
                <span className="font-mono font-extrabold text-gray-900 dark:text-white text-sm">
                  {otherGrams > 0 ? `${otherGrams.toFixed(3)} g` : '—'}
                </span>
              </div>
              <div className="flex justify-between items-center text-gray-500 pt-1 border-t border-dashed border-amber-200 dark:border-gray-800">
                <span>{language === 'MM' ? 'ကျပ်-ပဲ-ရွေး:' : 'KPY Equivalent:'}</span>
                <span className="font-mono font-bold text-amber-800 dark:text-amber-300">
                  {otherGrams > 0 ? formatKPYMyanmar(otherKpy) : '—'}
                </span>
              </div>
              {otherNotes && (
                <div className="flex justify-between items-start text-gray-500 pt-1 border-t border-dashed border-amber-200 dark:border-gray-800">
                  <span>{language === 'MM' ? 'မှတ်ချက်:' : 'Notes:'}</span>
                  <span className="italic text-gray-700 dark:text-gray-300 text-right max-w-[200px] break-words">
                    {otherNotes}
                  </span>
                </div>
              )}
            </div>

            <div className="p-3 rounded-xl bg-gray-50 dark:bg-[#121212] text-[11px] text-gray-500 space-y-1">
              <div className="font-bold text-gray-700 dark:text-gray-300 flex items-center gap-1">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                <span>{language === 'MM' ? 'အလိုအလျောက် ချိတ်ဆက်မှုများ' : 'Automations:'}</span>
              </div>
              <p>• {language === 'MM' ? 'ဘောင်ချာမှတ်တမ်းတွင် အခြားမှတ်တမ်းများကဲ့သို့ ကြည့်ရှု/ပရင့်ထုတ်နိုင်ပါမည်' : 'Viewable & printable in Voucher History like other records'}</p>
              <p>• {language === 'MM' ? 'အဟောင်းထည် စာရင်း (Old Gold) အဝင်ထဲသို့လည်း အလိုအလျောက် သွင်းသွားပါမည်' : 'Automatically recorded in Old Gold Inflow'}</p>
            </div>
          </section>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 2. PURCHASE TAB (အဝယ် - ရွှေဟောင်းဝယ်ယူခြင်း) */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'PURCHASE' && (
        <div className="max-w-3xl mx-auto bg-white dark:bg-[#1A1A1A] rounded-2xl border border-gray-200 dark:border-gray-800 p-6 shadow-xs">
          
          <div className="pb-4 border-b border-gray-200 dark:border-gray-800">
            <h3 className="font-bold text-gray-900 dark:text-white text-base flex items-center space-x-2">
              <ArrowDownLeft className="w-5 h-5 text-blue-600" />
              <span>{language === 'MM' ? 'ဧည့်သည်ထံမှ ရွှေပြန်လည်ဝယ်ယူခြင်း (Gold Buyback)' : 'Customer Gold Purchase / Buyback'}</span>
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {language === 'MM'
                ? 'ကျောက်ချိန် နုတ်ပြီး ရိုက်ထည့်သော ဝယ်ဈေးအတိုင်း တန်ဖိုးရှင်းတွက်သည်'
                : 'Net = Gross − Gem; payout from buy price'}
            </p>
          </div>

          <div className="mt-5 space-y-4">
            
            {/* Customer info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  {language === 'MM' ? 'ရောင်းချသူ အမည် (Customer Name):' : 'Seller Name:'}
                </label>
                <input
                  type="text"
                  value={purCustomerName}
                  onChange={(e) => setPurCustomerName(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  {language === 'MM' ? 'ဖုန်းနံပါတ် (Phone):' : 'Phone:'}
                </label>
                <input
                  type="text"
                  value={purCustomerPhone}
                  onChange={(e) => setPurCustomerPhone(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] dark:text-white"
                />
              </div>
            </div>

            {/* Item & Purity */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  {language === 'MM' ? 'ပစ္စည်းဖော်ပြချက်:' : 'Item Description:'}
                </label>
                <input
                  type="text"
                  value={purItemName}
                  onChange={(e) => setPurItemName(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  {language === 'MM' ? 'ပစ္စည်းအမျိုးအစား:' : 'Category:'}
                </label>
                <select
                  value={purCategory}
                  onChange={(e) => setPurCategory(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] dark:text-white font-bold"
                >
                  {productCategories.map((c) => (
                    <option key={c.id || c.code} value={c.code}>
                      {language === 'MM' ? c.name_mm : c.name_en || c.name_mm}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  {language === 'MM' ? 'ရွှေရည် (Purity Quality):' : 'Purity Quality:'}
                </label>
                <select
                  value={purPurity}
                  onChange={(e) => setPurPurity(e.target.value as GoldPurity)}
                  className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] dark:text-white font-bold"
                >
                  {Object.entries(PURITY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {language === 'MM' ? v.mm : v.en}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Weights & Deductions Box */}
            <div className="p-4 rounded-xl bg-gray-50 dark:bg-[#141414] border border-gray-200 dark:border-gray-800 space-y-3">
              <div className="text-xs font-bold text-gray-800 dark:text-gray-200 flex items-center justify-between">
                <span>{language === 'MM' ? '၁။ အထည်ချိန် (Gross Weight)' : '1. Gross Weight'}</span>
                <span className="text-gray-400 font-normal">Gram · ကျပ် / ပဲ / ရွေး</span>
              </div>
              <div className="flex flex-wrap items-end gap-y-2">
                <div className="w-[7.5rem]">
                  <label className="text-[11px] text-gray-500 block mb-0.5">Gram</label>
                  <NumberInput
                    min={0}
                    step={0.001}
                    value={purGrossGrams}
                    onChange={applyPurGrossFromGrams}
                    className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-[#D4AF37]/50 bg-white dark:bg-[#1A1A1A]"
                  />
                </div>
                <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                <div className="hidden sm:block w-px self-stretch bg-gray-300 dark:bg-gray-600 my-1" />
                <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                <div className="flex flex-wrap gap-1.5">
                  <div className="w-[4.5rem]">
                    <label className="text-[11px] text-gray-500 block mb-0.5">ကျပ်</label>
                    <NumberInput
                      min={0}
                      value={purGrossKyat}
                      onChange={(v) => applyPurGrossFromKpy(v, purGrossPae, purGrossYway)}
                      className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]"
                    />
                  </div>
                  <div className="w-[4.5rem]">
                    <label className="text-[11px] text-gray-500 block mb-0.5">ပဲ</label>
                    <NumberInput
                      min={0}
                      max={15}
                      value={purGrossPae}
                      onChange={(v) => applyPurGrossFromKpy(purGrossKyat, v, purGrossYway)}
                      className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]"
                    />
                  </div>
                  <div className="w-[4.5rem]">
                    <label className="text-[11px] text-gray-500 block mb-0.5">ရွေး</label>
                    <NumberInput
                      min={0}
                      step={0.1}
                      value={purGrossYway}
                      onChange={(v) => applyPurGrossFromKpy(purGrossKyat, purGrossPae, v)}
                      className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]"
                    />
                  </div>
                </div>
              </div>

              {/* နုတ်ပယ်ချက် = ကျောက်ချိန် သာ */}
              <div className="border-t border-gray-200 dark:border-gray-700 pt-3 space-y-2">
                <div className="text-xs font-bold text-sky-700 dark:text-sky-300 flex items-center justify-between">
                  <span>{language === 'MM' ? '၂။ နုတ်ပယ်ချက် — ကျောက်ချိန်' : '2. Deduction — Gemstone'}</span>
                  <span className="text-gray-400 font-normal">Gram · ကျပ် / ပဲ / ရွေး</span>
                </div>
                <div className="flex flex-wrap items-end gap-y-2">
                  <div className="w-[7.5rem]">
                    <label className="text-[11px] text-gray-500 block mb-0.5">Gram</label>
                    <NumberInput
                      min={0}
                      step={0.001}
                      value={purGemGrams}
                      onChange={applyPurGemFromGrams}
                      className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-[#D4AF37]/50 bg-white dark:bg-[#1A1A1A]"
                    />
                  </div>
                  <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                  <div className="hidden sm:block w-px self-stretch bg-gray-300 dark:bg-gray-600 my-1" />
                  <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                  <div className="flex flex-wrap gap-1.5">
                    <div className="w-[4.5rem]">
                      <label className="text-[11px] text-gray-500 block mb-0.5">ကျပ်</label>
                      <NumberInput
                        min={0}
                        value={purGemKyat}
                        onChange={(v) => applyPurGemFromKpy(v, purGemPae, purGemYway)}
                        className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]"
                      />
                    </div>
                    <div className="w-[4.5rem]">
                      <label className="text-[11px] text-gray-500 block mb-0.5">ပဲ</label>
                      <NumberInput
                        min={0}
                        value={purGemPae}
                        onChange={(v) => applyPurGemFromKpy(purGemKyat, v, purGemYway)}
                        className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]"
                      />
                    </div>
                    <div className="w-[4.5rem]">
                      <label className="text-[11px] text-gray-500 block mb-0.5">ရွေး</label>
                      <NumberInput
                        min={0}
                        step={0.1}
                        value={purGemYway}
                        onChange={(v) => applyPurGemFromKpy(purGemKyat, purGemPae, v)}
                        className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Net weight + editable buy rate */}
              <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 space-y-3">
                <div className="text-xs font-bold text-blue-800 dark:text-blue-300 flex items-center justify-between">
                  <span>{language === 'MM' ? 'အဝယ် ရွှေချိန်စင် (Net)' : 'Net buyback weight'}</span>
                  <span className="text-blue-400/80 font-normal">Gram · ကျပ် / ပဲ / ရွေး</span>
                </div>
                <div className="flex flex-wrap items-end gap-y-2">
                  <div className="w-[7.5rem]">
                    <label className="text-[11px] text-blue-500/80 block mb-0.5">Gram</label>
                    <input
                      type="text"
                      readOnly
                      value={purNetGrams.toFixed(3)}
                      className="w-full px-2.5 py-1.5 text-xs font-extrabold rounded-lg border border-blue-300 dark:border-blue-800 bg-white/80 dark:bg-[#1A1A1A] text-blue-900 dark:text-blue-200 font-mono"
                    />
                  </div>
                  <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                  <div className="hidden sm:block w-px self-stretch bg-blue-300 dark:bg-blue-700 my-1" />
                  <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                  <div className="flex flex-wrap gap-1.5">
                    <div className="w-[4.5rem]">
                      <label className="text-[11px] text-blue-500/80 block mb-0.5">ကျပ်</label>
                      <input
                        type="text"
                        readOnly
                        value={purNetKpy.kyat}
                        className="w-full px-1.5 py-1.5 text-xs font-extrabold rounded-lg border border-blue-300 dark:border-blue-800 bg-white/80 dark:bg-[#1A1A1A] font-mono"
                      />
                    </div>
                    <div className="w-[4.5rem]">
                      <label className="text-[11px] text-blue-500/80 block mb-0.5">ပဲ</label>
                      <input
                        type="text"
                        readOnly
                        value={purNetKpy.pae}
                        className="w-full px-1.5 py-1.5 text-xs font-extrabold rounded-lg border border-blue-300 dark:border-blue-800 bg-white/80 dark:bg-[#1A1A1A] font-mono"
                      />
                    </div>
                    <div className="w-[4.5rem]">
                      <label className="text-[11px] text-blue-500/80 block mb-0.5">ရွေး</label>
                      <input
                        type="text"
                        readOnly
                        value={purNetKpy.yway}
                        className="w-full px-1.5 py-1.5 text-xs font-extrabold rounded-lg border border-blue-300 dark:border-blue-800 bg-white/80 dark:bg-[#1A1A1A] font-mono"
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-blue-200 dark:border-blue-800 pt-3 space-y-3">
                  {isPurThai ? (
                    <>
                      <div className="flex flex-wrap items-end gap-3">
                        <div className="min-w-[10rem] flex-1">
                          <label className="text-xs font-bold text-blue-800 dark:text-blue-300 block mb-1.5">
                            {language === 'MM'
                              ? 'ထိုင်းရွှေပေါက်ဈေး (ဘတ်တန်)'
                              : 'Thai market price (฿ / kyat)'}
                          </label>
                          <input
                            type="text"
                            readOnly
                            value={formatBaht(purThaiMarketBaht)}
                            className="w-full px-3 py-2 text-sm font-extrabold font-mono rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-[#121212] text-blue-900 dark:text-blue-200"
                          />
                        </div>
                        <div className="min-w-[10rem] flex-1">
                          <label className="text-xs font-bold text-blue-800 dark:text-blue-300 block mb-1.5">
                            {language === 'MM'
                              ? 'တကယ်ဝယ်မည့် ထိုင်းရွှေပေါက်ဈေး (ဘတ်တန်)'
                              : 'Actual Thai buy price (฿ / kyat)'}
                          </label>
                          <NumberInput
                            min={0}
                            step={100}
                            value={purBuyPriceBahtInput}
                            onChange={(v) => {
                              setPurBuyPriceBahtInput(v);
                              setPurManualAmount('');
                            }}
                            className="w-full px-3 py-2 text-sm font-extrabold font-mono rounded-xl border border-blue-300 dark:border-blue-700 bg-white dark:bg-[#121212]"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-end gap-3">
                        <div className="min-w-[10rem] flex-1">
                          <label className="text-xs font-bold text-blue-800 dark:text-blue-300 block mb-1.5">
                            {language === 'MM'
                              ? 'ပေါက်ဈေး MMK တန်ဖိုး (readonly)'
                              : 'Market price in MMK (readonly)'}
                          </label>
                          <input
                            type="text"
                            readOnly
                            value={formatMMK(Math.round(bahtToMmk(purThaiMarketBaht, fxRate)))}
                            className="w-full px-3 py-2 text-sm font-extrabold font-mono rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-[#121212] text-blue-900 dark:text-blue-200"
                          />
                        </div>
                        <div className="min-w-[10rem] flex-1">
                          <label className="text-xs font-bold text-blue-800 dark:text-blue-300 block mb-1.5">
                            {language === 'MM'
                              ? 'ဝယ်ဈေး MMK တန်ဖိုး (readonly)'
                              : 'Buy price in MMK (readonly)'}
                          </label>
                          <input
                            type="text"
                            readOnly
                            value={formatMMK(purBuyRateMmk)}
                            className="w-full px-3 py-2 text-sm font-extrabold font-mono rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-[#121212] text-blue-900 dark:text-blue-200"
                          />
                        </div>
                      </div>
                      <p className="text-[10px] text-gray-500">
                        {language === 'MM'
                          ? 'ဘတ်ဈေးနှစ်ခုကို MMK သို့ ပြန်ပြောင်းပြသည် — ဝယ်ဈေးဖြင့်သာ တွက်မည်၊ 0 ဖျက်ပြီး ရိုက်ပြင်နိုင်သည်'
                          : 'Both Baht rates shown as MMK — payout uses buy price; clear 0 and type freely'}
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-end gap-3">
                        <div className="min-w-[10rem] flex-1">
                          <label className="text-xs font-bold text-blue-800 dark:text-blue-300 block mb-1.5">
                            {language === 'MM'
                              ? 'ယနေ့ပေါက်ဈေး (ကျပ်တန်)'
                              : 'Today market rate (per kyat)'}
                          </label>
                          <input
                            type="text"
                            readOnly
                            value={formatMMK(purMarketRateMmk)}
                            className="w-full px-3 py-2 text-sm font-extrabold font-mono rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-[#121212] text-blue-900 dark:text-blue-200"
                          />
                        </div>
                        <div className="min-w-[10rem] flex-1">
                          <label className="text-xs font-bold text-blue-800 dark:text-blue-300 block mb-1.5">
                            {language === 'MM' ? 'ဝယ်ဈေး (ကျပ်တန်)' : 'Buy price (per kyat)'}
                          </label>
                          <NumberInput
                            min={0}
                            step={1000}
                            value={purBuyPriceInput}
                            onChange={(v) => {
                              setPurBuyPriceInput(v);
                              setPurManualAmount('');
                            }}
                            className="w-full px-3 py-2 text-sm font-extrabold font-mono rounded-xl border border-blue-300 dark:border-blue-700 bg-white dark:bg-[#121212]"
                          />
                        </div>
                      </div>
                      <p className="text-[10px] text-gray-500">
                        {language === 'MM'
                          ? 'ဝယ်ဈေးဖြင့်သာ တွက်မည် — 0 ဖျက်ပြီး ရိုက်ပြင်နိုင်သည်'
                          : 'Payout uses buy price — clear 0 and type freely'}
                      </p>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Payout & Payment Method */}
            <div className="p-4 rounded-xl bg-[#FAF8F2] dark:bg-[#201D17] border border-[#D4AF37]/30 space-y-3">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex-1 w-full space-y-2">
                  <span className="text-xs text-[#B8860B] dark:text-[#E5C158] font-bold block">
                    {language === 'MM' ? 'ထုတ်ပေးငွေ (manual ရိုက်နိုင်):' : 'Payout amount (editable):'}
                  </span>
                  <div className="flex flex-wrap gap-3 items-end">
                    <div className="min-w-[12rem] flex-1">
                      <label className="text-[10px] text-gray-500 block mb-0.5">MMK</label>
                      <input
                        type="number"
                        value={purManualAmount === '' ? purCalcPayoutMmk : Number(purManualAmount)}
                        onChange={(e) => setPurManualAmount(e.target.value)}
                        className="w-full px-3 py-2 text-xl font-extrabold font-mono rounded-xl border border-[#D4AF37]/40 bg-white dark:bg-[#121212] text-[#996515] dark:text-amber-300"
                      />
                    </div>
                  </div>
                  <span className="text-[10px] text-gray-500 block">
                    {language === 'MM'
                      ? `တွက်ချက် = ${formatMMK(purCalcPayoutMmk)}`
                      : `Calculated = ${formatMMK(purCalcPayoutMmk)}`}
                  </span>
                </div>
                <div className="flex items-center space-x-1.5">
                  {(['CASH', 'KPAY', 'WAVEPAY', 'BANK_TRANSFER'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPurPaymentMethod(m)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                        purPaymentMethod === m
                          ? 'bg-blue-600 text-white border-blue-700'
                          : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-gray-600 block mb-1">
                  {language === 'MM' ? 'မှတ်ချက်' : 'Notes'}
                </label>
                <textarea
                  value={purNotes}
                  onChange={(e) => setPurNotes(e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212]"
                />
              </div>
              <div className="text-[11px] text-gray-500 flex flex-wrap gap-3">
                <span>Type: {isPurThai ? 'Thai' : 'Myanmar'}</span>
                <span>Gram: {purNetGrams.toFixed(3)} g</span>
                <span>Amount: {formatMMK(purTotalPayout)}</span>
              </div>
            </div>

            <button
              onClick={handleCompletePurchase}
              className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md transition flex items-center justify-center space-x-2"
            >
              <Printer className="w-4 h-4" />
              <span>{language === 'MM' ? 'အဝယ်ဘောင်ချာ ထုတ်ယူပြီး ငွေရှင်းမည်' : 'Complete Buyback & Print Voucher'}</span>
            </button>

            <p className="text-[11px] text-gray-500 text-center">
              {language === 'MM'
                ? 'အဝယ်ပစ္စည်းများသည် စတော့ထဲ မဝင်ဘဲ «အဟောင်းထည်» စာရင်းတွင် ပြမည်'
                : 'Purchased items are not added to inventory — they appear under Old Gold'}
            </p>

          </div>

        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 3. EXCHANGE TAB */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'EXCHANGE' && (
        <div className="max-w-3xl mx-auto bg-white dark:bg-[#1A1A1A] rounded-2xl border border-gray-200 dark:border-gray-800 p-6 shadow-xs space-y-4">
          <div className="pb-3 border-b border-gray-200 dark:border-gray-800">
            <h3 className="font-bold text-gray-900 dark:text-white text-base flex items-center gap-2">
              <ArrowLeftRight className="w-5 h-5 text-emerald-600" />
              {language === 'MM' ? 'ပစ္စည်းအလဲအလှယ် (Exchange)' : 'Gold Exchange'}
            </h3>
            <p className="text-xs text-gray-500 mt-1">
              {language === 'MM'
                ? 'Voucher No → အချက်အလက် + ဝယ်ရက် စစ်ဆေး → အသစ် Item Code → Inventory ပြန်ပေါင်း / အသစ်နှုတ်'
                : 'Voucher no → details + sale date check → new item code → restore / deduct stock'}
            </p>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-gray-800 dark:text-gray-200">
              {language === 'MM' ? '၁။ အရောင်း Voucher No' : '1. Sale voucher no'}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={excVoucherNo}
                onChange={(e) => {
                  setExcVoucherNo(e.target.value);
                  setExcVoucherError('');
                  setExcReturnLineId('');
                  setExcNewCode('');
                  setExcNewError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    lookupExcVoucher();
                  }
                }}
                placeholder={
                  language === 'MM'
                    ? 'ဥပမာ INV-20260929-6161'
                    : 'e.g. INV-20260929-6161'
                }
                className="flex-1 px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] font-mono"
              />
              <button
                type="button"
                onClick={lookupExcVoucher}
                className="px-3 py-2 rounded-xl bg-[#996515] hover:bg-[#7a5010] text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
                {language === 'MM' ? 'ရှာမည်' : 'Lookup'}
              </button>
            </div>
            {excVoucherError && (
              <p className="text-xs text-rose-600 dark:text-rose-400 font-semibold">{excVoucherError}</p>
            )}
          </div>

          {excVoucher && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/80 dark:bg-amber-950/20 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                  {language === 'MM' ? 'Voucher အချက်အလက်' : 'Voucher details'}
                </p>
                <span className="font-mono text-[11px] font-bold text-[#996515]">
                  {excVoucher.invoiceNo}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
                <p>
                  <span className="text-gray-500">{language === 'MM' ? 'ဧည့်သည်:' : 'Customer:'}</span>{' '}
                  <span className="font-semibold">{excVoucher.customerName || '—'}</span>
                  {excVoucher.customerPhone ? ` · ${excVoucher.customerPhone}` : ''}
                </p>
                <p>
                  <span className="text-gray-500">{language === 'MM' ? 'ဝယ်ရက်:' : 'Purchase date:'}</span>{' '}
                  <span className="font-mono font-extrabold text-amber-800 dark:text-amber-300">
                    {formatDate(excVoucher.saleDate)}
                  </span>
                  {excDaysSinceSale != null && (
                    <span className="ml-2 text-gray-500">
                      ({excDaysSinceSale === 0
                        ? language === 'MM'
                          ? 'ယနေ့'
                          : 'today'
                        : language === 'MM'
                          ? `${excDaysSinceSale} ရက်ကြာ`
                          : `${excDaysSinceSale} day(s) ago`}
                      )
                    </span>
                  )}
                </p>
              </div>

              {excExpired && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-rose-800 dark:text-rose-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p className="text-xs font-bold leading-snug">
                    {language === 'MM'
                      ? 'သတိပေးချက် — ဝယ်ပြီး တစ်ရက်ထက် ကျော်နေပါပြီ။ ဤ voucher ဖြင့် လဲလှယ်၍ မရတော့ပါ။'
                      : 'Warning — more than one day has passed since purchase. Exchange is not allowed.'}
                  </p>
                </div>
              )}

              {!excExpired && (
                <div className="space-y-1.5 pt-1">
                  <p className="text-[11px] font-bold text-amber-900 dark:text-amber-200">
                    {language === 'MM'
                      ? 'ပြန်သွင်းမည့် ပစ္စည်း ရွေးပါ'
                      : 'Select item to return'}
                  </p>
                  {excVoucher.options.length === 0 ? (
                    <p className="text-xs text-rose-600 font-semibold">
                      {language === 'MM'
                        ? 'လဲလှယ်နိုင်သော (SOLD) ပစ္စည်း မရှိပါ'
                        : 'No returnable (SOLD) items'}
                    </p>
                  ) : (
                    excVoucher.options.map((opt) => {
                      const selected = excReturnLineId === opt.line.id;
                      return (
                        <button
                          key={opt.line.id}
                          type="button"
                          onClick={() => {
                            setExcReturnLineId(opt.line.id);
                            setExcNewCode('');
                            setExcNewError('');
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-lg border text-xs transition ${
                            selected
                              ? 'border-[#996515] bg-white dark:bg-[#1A1A1A] ring-1 ring-[#996515]/40'
                              : 'border-amber-200/80 dark:border-amber-900/40 bg-white/70 dark:bg-[#121212] hover:border-[#996515]/50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-semibold text-gray-900 dark:text-white truncate">
                                {opt.inv.name_mm || opt.inv.name}
                              </p>
                              <p className="font-mono text-[10px] text-[#996515] mt-0.5">
                                {opt.inv.barcode}
                              </p>
                              <p className="text-[10px] text-gray-500 mt-0.5">
                                {PURITY_LABELS[opt.inv.purity]?.mm || opt.inv.purity}
                                {' · '}
                                {opt.inv.net_weight_kyat}က {opt.inv.net_weight_pae}ပ{' '}
                                {opt.inv.net_weight_yway}ရ
                              </p>
                            </div>
                            <span className="font-mono font-bold text-[11px] shrink-0">
                              {formatMMK(Number(opt.line.subtotal || 0))}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}

          {excSold && !excExpired && (
            <div className="space-y-3 pt-1">
              <p className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                {language === 'MM'
                  ? '၂။ လဲချင်သော အသစ်ပစ္စည်း'
                  : '2. New item to exchange for'}
              </p>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-gray-600 dark:text-gray-400">
                  Item Code
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={excNewCode}
                    onChange={(e) => {
                      setExcNewCode(e.target.value);
                      setExcNewError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        lookupExcNew();
                      }
                    }}
                    placeholder={
                      language === 'MM'
                        ? 'Item Code / ဘားကုဒ် ရိုက်ထည့်ပါ'
                        : 'Type item code / barcode'
                    }
                    className="flex-1 px-3 py-2 text-xs rounded-xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-[#121212] font-mono"
                  />
                  <button
                    type="button"
                    onClick={lookupExcNew}
                    className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
                  >
                    <Search className="w-3.5 h-3.5" />
                    {language === 'MM' ? 'ရှာမည်' : 'Lookup'}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-gray-600 dark:text-gray-400">
                  {language === 'MM' ? 'Item Name (ရှာ၍ ရွေးရန်)' : 'Item name (searchable)'}
                </label>
                <InventorySearchSelect
                  items={inventory}
                  value={excNewItem}
                  excludeIds={excSold ? [excSold.inv.id] : []}
                  language={language}
                  placeholder={
                    language === 'MM'
                      ? 'ပစ္စည်းအမည် ရွေးရန် / ရှာရန်…'
                      : 'Select / search item name…'
                  }
                  onChange={(item) => {
                    setExcNewError('');
                    if (!item) {
                      setExcNewCode('');
                      return;
                    }
                    setExcNewCode(item.barcode);
                  }}
                />
              </div>

              {excNewError && (
                <p className="text-xs text-rose-600 dark:text-rose-400 font-semibold">{excNewError}</p>
              )}

              {excNewItem && (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/80 dark:bg-emerald-950/20 p-3 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-emerald-900 dark:text-emerald-200">
                      {language === 'MM' ? 'အသစ်ပစ္စည်း အချက်အလက်' : 'New item details'}
                    </p>
                    <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                      {excNewItem.barcode}
                    </span>
                  </div>
                  <p>
                    <span className="text-gray-500">{language === 'MM' ? 'အမည်:' : 'Name:'}</span>{' '}
                    <span className="font-semibold">{excNewItem.name_mm || excNewItem.name}</span>
                    {' · '}
                    {PURITY_LABELS[excNewItem.purity]?.mm || excNewItem.purity}
                  </p>
                  <p className="font-mono text-gray-600 dark:text-gray-400">
                    {excNewItem.net_weight_kyat}က {excNewItem.net_weight_pae}ပ {excNewItem.net_weight_yway}ရ
                    {excNewItem.thai_weight_unit
                      ? ` · ${Number(excNewItem.thai_weight_unit).toFixed(3)} g`
                      : ''}
                  </p>
                  <p className="font-mono font-bold text-emerald-800 dark:text-emerald-300">
                    {language === 'MM' ? 'အသစ်ဈေး (live):' : 'New price (live):'}{' '}
                    {formatMMK(excNewPrice)}
                  </p>
                </div>
              )}

              {excNewItem && (
                <>
                  <div
                    className={`flex items-center justify-between p-3 rounded-xl border ${
                      excRefund > 0
                        ? 'bg-sky-50 dark:bg-sky-950/20 border-sky-200 dark:border-sky-900'
                        : 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900'
                    }`}
                  >
                    <div className="text-xs space-y-0.5">
                      <p
                        className={`font-bold ${
                          excRefund > 0
                            ? 'text-sky-800 dark:text-sky-300'
                            : 'text-emerald-800 dark:text-emerald-300'
                        }`}
                      >
                        {excRefund > 0
                          ? language === 'MM'
                            ? 'ဧည့်သည်ပြန်ရမည့်ငွေ'
                            : 'Refund to customer'
                          : language === 'MM'
                            ? 'ဧည့်သည်ပေးရမည့်ကျန်ငွေ'
                            : 'Customer net due'}
                      </p>
                      <p className="text-[10px] text-gray-500 font-mono">
                        {excRefund > 0
                          ? `${formatMMK(excTradeCredit)} − ${formatMMK(excNewPrice)}`
                          : `${formatMMK(excNewPrice)} − ${formatMMK(excTradeCredit)}`}
                      </p>
                    </div>
                    <span
                      className={`text-xl font-mono font-extrabold ${
                        excRefund > 0
                          ? 'text-sky-700 dark:text-sky-300'
                          : 'text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {formatMMK(excRefund > 0 ? excRefund : excNetDue)}
                    </span>
                  </div>

                  {excRefund > 0 ? (
                    <p className="text-[11px] text-sky-700 dark:text-sky-300 font-semibold px-1">
                      {language === 'MM'
                        ? 'အသစ်ဈေး ပိုနည်းသောကြောင့် ဧည့်သည်ထံ ငွေပြန်ပေးရမည်။'
                        : 'New item is cheaper — refund this amount to the customer.'}
                    </p>
                  ) : (
                    <input
                      type="number"
                      min={0}
                      value={excPaid}
                      onChange={(e) => setExcPaid(e.target.value)}
                      placeholder={
                        language === 'MM'
                          ? 'ပေးသွင်းငွေ (အလွတ် = ကျန်ငွေအပြည့်)'
                          : 'Amount paid (blank = full due)'
                      }
                      className="w-full px-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212]"
                    />
                  )}

                  <button
                    type="button"
                    onClick={() => void handleCompleteExchange()}
                    className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm flex items-center justify-center gap-2"
                  >
                    <CheckCircle className="w-4 h-4" />
                    {language === 'MM' ? 'အလဲအလှယ် ပြီးစီးမည်' : 'Complete Exchange'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 4. SHOP_OUT — remove stock with note (ဆိုင်ထုတ်) */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'SHOP_OUT' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 min-h-[70vh]">
          <section className="xl:col-span-6 flex flex-col rounded-2xl bg-white dark:bg-[#1A1A1A] border border-gray-200 dark:border-gray-800 shadow-xs overflow-hidden min-w-0">
            <div className="px-3 py-2.5 border-b border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <PackageMinus className="w-4 h-4 text-rose-600 shrink-0" />
                <div className="min-w-0">
                  <h3 className="font-bold text-xs text-gray-900 dark:text-white truncate">
                    {language === 'MM' ? 'ဆိုင်ရှိ ပစ္စည်းများ' : 'In-stock items'}
                  </h3>
                  <p className="text-[10px] text-gray-500 leading-tight">
                    {language === 'MM'
                      ? 'နှိပ်ပြီး ညာဘက်သို့ ထည့်မည်'
                      : 'Click to add →'}
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900">
                {outStockItems.length} {language === 'MM' ? 'ထည်' : ''}
              </span>
            </div>

            <div className="px-2.5 py-2 border-b border-gray-100 dark:border-gray-900">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={outSearch}
                  onChange={(e) => setOutSearch(e.target.value)}
                  placeholder={
                    language === 'MM'
                      ? 'ဘားကုဒ် / အမည်…'
                      : 'Barcode / name…'
                  }
                  className="w-full pl-8 pr-2 py-1.5 text-[11px] rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#121212] dark:text-white font-medium focus:ring-2 focus:ring-rose-400 focus:outline-hidden"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1.5 max-h-[58vh]">
              {outFiltered.length === 0 ? (
                <p className="text-center text-[11px] text-gray-400 py-8">
                  {language === 'MM' ? 'ပစ္စည်း မရှိပါ' : 'No items'}
                </p>
              ) : (
                outFiltered.map((item) => {
                  const thai = isThaiItem(item);
                  const cat = masterCategories.find((c) => c.code === item.category);
                  const catName =
                    language === 'MM'
                      ? cat?.name_mm || item.category
                      : cat?.name_en || item.category;
                  const grossLabel = formatKPYMyanmar({
                    kyat: item.weight_kyat,
                    pae: item.weight_pae,
                    yway: item.weight_yway,
                  });
                  const netLabel = thai
                    ? `${Number(item.thai_weight_unit || 0).toFixed(2)} g`
                    : formatKPYMyanmar({
                        kyat: item.net_weight_kyat,
                        pae: item.net_weight_pae,
                        yway: item.net_weight_yway,
                      });
                  const craftTotal =
                    Number(item.craftsmanship_fee || 0) +
                    Number(item.craftsmanship_profit_fee || 0);
                  const stoneTotal =
                    Number(item.stone_price || 0) + Number(item.stone_profit_price || 0);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => addOutItem(item)}
                      className="w-full text-left px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-800 hover:border-rose-300 dark:hover:border-rose-800 bg-white dark:bg-[#121212] transition"
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-[11px] leading-snug text-gray-900 dark:text-white line-clamp-2">
                            {language === 'MM' ? item.name_mm || item.name : item.name}
                          </div>
                          <div className="text-[9px] font-mono text-gray-400 mt-0.5 truncate">
                            {item.barcode}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 text-[9px] font-bold px-1 py-0.5 rounded ${
                            thai
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                              : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {thai
                            ? language === 'MM'
                              ? 'ထိုင်း'
                              : 'Thai'
                            : language === 'MM'
                              ? 'မြန်မာ'
                              : 'MM'}
                        </span>
                      </div>
                      <div className="mt-1 grid grid-cols-2 gap-x-1.5 gap-y-0.5 text-[9px] leading-tight">
                        <div className="text-gray-500 truncate">
                          <span className="text-gray-400">
                            {language === 'MM' ? 'အမျိုးအစား' : 'Cat'}
                          </span>{' '}
                          <span className="font-semibold text-gray-700 dark:text-gray-300">
                            {catName}
                          </span>
                        </div>
                        <div className="text-gray-500 truncate text-right">
                          <span className="text-gray-400">
                            {language === 'MM' ? 'ရည်' : 'Purity'}
                          </span>{' '}
                          <span className="font-semibold text-[#996515] dark:text-amber-300">
                            {PURITY_LABELS[item.purity]?.mm || item.purity}
                          </span>
                        </div>
                        {!thai && (
                          <div className="text-gray-500 col-span-2 font-mono">
                            <span className="text-gray-400">
                              {language === 'MM' ? 'အထည်' : 'Gross'}
                            </span>{' '}
                            {grossLabel}
                          </div>
                        )}
                        <div className="text-gray-500 col-span-2 font-mono">
                          <span className="text-gray-400">
                            {language === 'MM' ? 'ရွှေချိန်' : 'Net'}
                          </span>{' '}
                          <span className="font-bold text-gray-800 dark:text-gray-200">
                            {netLabel}
                          </span>
                        </div>
                        {craftTotal > 0 && (
                          <div className="text-gray-500 font-mono">
                            <span className="text-gray-400">
                              {language === 'MM' ? 'လက်ခ' : 'Craft'}
                            </span>{' '}
                            {formatMMK(craftTotal)}
                          </div>
                        )}
                        {stoneTotal > 0 && (
                          <div className="text-gray-500 font-mono text-right">
                            <span className="text-gray-400">
                              {language === 'MM' ? 'ကျောက်' : 'Stone'}
                            </span>{' '}
                            {formatMMK(stoneTotal)}
                          </div>
                        )}
                        <div className="col-span-2 font-mono font-bold text-[10px] text-rose-700 dark:text-rose-300 pt-0.5 border-t border-gray-100 dark:border-gray-800 mt-0.5">
                          <span className="font-semibold text-gray-400 mr-1">
                            {language === 'MM' ? 'ခန့်မှန်း' : 'Est.'}
                          </span>
                          {formatMMK(Number(item.selling_price_estimated || 0))}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          <section className="xl:col-span-6 flex flex-col rounded-2xl bg-white dark:bg-[#1A1A1A] border border-gray-200 dark:border-gray-800 shadow-xs overflow-hidden">
            <div className="px-4 py-3.5 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
              <h3 className="font-bold text-sm text-gray-900 dark:text-white">
                {language === 'MM' ? 'ဆိုင်ထုတ် စာရင်း' : 'Shop-out list'}
              </h3>
              <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                {outCart.length} {language === 'MM' ? 'ခု' : 'items'}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2 max-h-[40vh]">
              {outCart.length === 0 ? (
                <p className="text-center text-xs text-gray-400 py-10">
                  {language === 'MM'
                    ? 'ဘယ်ဘက်မှ ပစ္စည်းများ ရွေးထည့်ပါ'
                    : 'Pick items on the left'}
                </p>
              ) : (
                outCart.map((inv) => {
                  const thai = isThaiItem(inv);
                  const cat = masterCategories.find((c) => c.code === inv.category);
                  const catName =
                    language === 'MM'
                      ? cat?.name_mm || inv.category
                      : cat?.name_en || inv.category;
                  return (
                    <div
                      key={inv.id}
                      className="p-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-[#121212]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-xs text-gray-900 dark:text-white truncate">
                            {language === 'MM' ? inv.name_mm || inv.name : inv.name}
                          </div>
                          <div className="text-[10px] font-mono text-gray-400">{inv.barcode}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeOutItem(inv.id)}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-gray-500">
                        <span>
                          {catName} · {PURITY_LABELS[inv.purity]?.mm || inv.purity}
                        </span>
                        <span className="font-mono">
                          {thai
                            ? `${Number(inv.thai_weight_unit || 0).toFixed(2)} g · ထိုင်း`
                            : `${formatKPYMyanmar({
                                kyat: inv.net_weight_kyat,
                                pae: inv.net_weight_pae,
                                yway: inv.net_weight_yway,
                              })} · မြန်မာ`}
                        </span>
                        <span className="font-mono font-semibold text-gray-700 dark:text-gray-300">
                          {formatMMK(Number(inv.selling_price_estimated || 0))}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-4 border-t border-gray-200 dark:border-gray-800 space-y-3">
              <div>
                <label className="text-[11px] font-bold text-rose-800 dark:text-rose-300 block mb-1.5">
                  {language === 'MM' ? 'မှတ်ချက် *' : 'Note *'}
                </label>
                <textarea
                  value={outNote}
                  onChange={(e) => setOutNote(e.target.value)}
                  rows={3}
                  placeholder={
                    language === 'MM'
                      ? 'ပစ္စည်းအားလုံး ထည့်ပြီးမှ အကြောင်းရင်း ရေးပါ…'
                      : 'After adding all items, write the reason…'
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-rose-200 dark:border-rose-900 bg-white dark:bg-[#121212] resize-none focus:ring-2 focus:ring-rose-400 focus:outline-hidden"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleCompleteShopOut()}
                disabled={outCart.length === 0 || outSaving}
                className="w-full py-3 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-bold text-sm flex items-center justify-center gap-2"
              >
                <CheckCircle className="w-4 h-4" />
                {outSaving
                  ? language === 'MM'
                    ? 'သိမ်းနေသည်…'
                    : 'Saving…'
                  : language === 'MM'
                    ? 'ဆိုင်ထုတ် သိမ်းမည်'
                    : 'Confirm Shop Out'}
              </button>
            </div>
          </section>
        </div>
      )}

    </div>
  );
};
