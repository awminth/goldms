import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useReactToPrint } from 'react-to-print';
import { useGoldShop } from '../context/GoldShopContext';
import {
  InventoryItem,
  GoldPurity,
  ItemType,
} from '../types/gold';
import {
  formatMMK,
  formatKPYMyanmar,
  formatKPYEnglish,
  calculateNetFromParts,
  generateBarcode,
  PURITY_LABELS,
  calculateGoldValuation,
  estimateSellingPrice,
  kpyToYway,
  gramsToKpy,
  kpyToGrams,
  ywayToKpy,
  KYAT_TO_GRAMS,
  KYAT_TO_PAE,
  PAE_TO_YWAY,
  THAI_GRAM_PRESETS,
  calculateThaiGoldPrice,
  bahtToMmk,
  mmkToBahtFromSell,
  resolveBahtMmkRate,
} from '../utils/goldCalculations';
import { formatDate, todayISO } from '../utils/dateFormat';
import {
  Plus,
  Filter,
  Trash2,
  Edit,
  Tag,
  Check,
  X,
  Printer,
  Sparkles,
  RefreshCw,
  RotateCcw,
  CalendarDays,
  Scale,
  Download,
  Gem,
  Layers,
} from 'lucide-react';
import { toPng } from 'html-to-image';
import { api } from '../services/api';
import { DataTable, type DataTableColumn } from './DataTable';
import { ExcelExportButton } from './ExcelExportButton';
import { exportToExcel } from '../utils/excelExport';
import { ModalOverlay } from './ModalOverlay';
import {
  InventoryBarcodeTag,
  BARCODE_TAG_PAGE_STYLE,
  getBarcodeTagPageStyle,
} from './InventoryBarcodeTag';
import { NumberInput } from './NumberInput';
import { DateInput } from './DateInput';
import { useDialog } from '../context/DialogContext';

/** Normalize inventory / transaction purity to a gold-class code (Setup GOLD_CLASS). */
function resolveGoldClassKey(purity?: string | null, itemType?: string | null): string {
  const p = String(purity || '').trim().toUpperCase();
  const t = String(itemType || '').trim().toUpperCase();
  if (p && p !== 'THAI_GOLD') {
    if (p.includes('ထိုင်း') && !p.toLowerCase().includes('second')) return 'THAI_GOLD';
    return p;
  }
  if (t === 'THAI_GOLD' || p === 'THAI_GOLD' || p.includes('THAI') || p.includes('ထိုင်း')) {
    return 'THAI_GOLD';
  }
  return p || 'OTHER';
}

function toDayISO(value?: string | null): string {
  if (!value) return '';
  const s = String(value).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/** Full-row text color by inventory status (like pawn lists). */
function inventoryStatusRowClass(status: string | undefined | null): string {
  switch (String(status || '').toUpperCase()) {
    case 'IN_STOCK':
      return 'text-emerald-700 dark:text-emerald-300';
    case 'SOLD':
      return 'text-slate-500 dark:text-slate-400';
    case 'RESERVED':
      return 'text-amber-700 dark:text-amber-300';
    case 'UNDER_PAWN':
      return 'text-sky-700 dark:text-sky-300';
    case 'SHOP_OUT':
      return 'text-violet-700 dark:text-violet-300';
    case 'WITH_GOLDSMITH':
      return 'text-rose-700 dark:text-rose-300';
    default:
      return '';
  }
}

interface InventoryViewProps {
  section?: 'list' | 'summary';
}

export const InventoryView: React.FC<InventoryViewProps> = ({
  section = 'list',
}) => {
  const {
    inventory,
    transactions,
    goldsmithJobs,
    addInventoryItem,
    addInventoryQuantity,
    updateInventoryItem,
    deleteInventoryItem,
    goldPrices,
    language,
    refreshData,
    masterCategories,
    shopSettings,
    getLivePriceForPurity,
    getGoldOriginLabel,
    isThaiGoldClass,
    getGoldOriginForPurity,
  } = useGoldShop();
  const dialog = useDialog();

  const barcodePrintRef = useRef<HTMLDivElement>(null);
  const handlePrintBarcodeTag = useReactToPrint({
    contentRef: barcodePrintRef,
    documentTitle: '',
    pageStyle: getBarcodeTagPageStyle(1.5, 0, false),
    // Avoid global voucher @media print rules (visibility/absolute) breaking sticker layout
    ignoreGlobalStyles: true,
    onBeforePrint: async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
    },
  });

  const formBarcodePrintRef = useRef<HTMLDivElement>(null);
  const handlePrintFormBarcodeTag = useReactToPrint({
    contentRef: formBarcodePrintRef,
    documentTitle: '',
    pageStyle: getBarcodeTagPageStyle(1.5, 0, false),
    ignoreGlobalStyles: true,
    onBeforePrint: async () => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      await new Promise<void>((resolve) => {
        window.setTimeout(() => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }, 30);
      });
    },
  });

  const [tagExporting, setTagExporting] = useState(false);

  const handleDownloadTagImage = async (item: InventoryItem) => {
    if (!barcodePrintRef.current) return;
    setTagExporting(true);
    try {
      // 4x pixel ratio for crystal clear high-DPI thermal printing (300-600 DPI)
      const dataUrl = await toPng(barcodePrintRef.current, {
        pixelRatio: 4,
        backgroundColor: '#ffffff',
        cacheBust: true,
      });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `Tag-${item.barcode || 'label'}-75x15mm.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      console.error(err);
      void dialog.alert(language === 'MM' ? 'ပုံထုတ်ယူ၍ မရပါ' : 'Failed to export image');
    } finally {
      setTagExporting(false);
    }
  };

  const kyatToGrams = shopSettings?.kyat_to_grams || KYAT_TO_GRAMS;


  // Movement summary date range (default: today → today)
  const [summaryFrom, setSummaryFrom] = useState(() => todayISO());
  const [summaryTo, setSummaryTo] = useState(() => todayISO());
  const myanmarSummaryTableRef = useRef<HTMLTableElement>(null);
  const thaiSummaryTableRef = useRef<HTMLTableElement>(null);
  const [myanmarSummaryVLines, setMyanmarSummaryVLines] = useState<number[]>([]);
  const [thaiSummaryVLines, setThaiSummaryVLines] = useState<number[]>([]);

  const inventoryItemWeights = (
    item: InventoryItem
  ): { grossGrams: number; gemGrams: number } => {
    const isThai = isThaiGoldClass(item.purity, item.item_type);
    const unit = Number(item.thai_weight_unit || 0);
    if (isThai && unit > 0) {
      return { grossGrams: Number(unit.toFixed(3)), gemGrams: 0 };
    }
    const grossGrams = Number(
      kpyToGrams(
        {
          kyat: Number(item.weight_kyat || 0),
          pae: Number(item.weight_pae || 0),
          yway: Number(item.weight_yway || 0),
        },
        kyatToGrams
      ).toFixed(3)
    );
    const gemGrams = Number(
      kpyToGrams(
        {
          kyat: Number(item.gemstone_weight_kyat || 0),
          pae: Number(item.gemstone_weight_pae || 0),
          yway: Number(item.gemstone_weight_yway || 0),
        },
        kyatToGrams
      ).toFixed(3)
    );
    return { grossGrams, gemGrams };
  };

  /**
   * Inventory movement by Setup GOLD_CLASS (မီးလင်း, 15A, …) for [from, to]:
   * - opening (ဆိုင်ရှိ): stocked before from − out before from
   * - dayIn (အဝင်): stocked in range
   * - dayOut (အထွက်): sold / shop-out / goldsmith send in range
   * - balance: opening + in − out
   * Tracks both အထည်ချိန် (Gross Weight g) and ကျောက်ချိန် (Gemstone Weight g).
   */
  const inventoryDateSummary = useMemo(() => {
    let from = summaryFrom || todayISO();
    let to = summaryTo || todayISO();
    if (from > to) {
      const tmp = from;
      from = to;
      to = tmp;
    }

    type Stat = {
      openingCount: number;
      openingGrossGrams: number;
      openingGemGrams: number;
      inCount: number;
      inGrossGrams: number;
      inGemGrams: number;
      outCount: number;
      outGrossGrams: number;
      outGemGrams: number;
    };
    const empty = (): Stat => ({
      openingCount: 0,
      openingGrossGrams: 0,
      openingGemGrams: 0,
      inCount: 0,
      inGrossGrams: 0,
      inGemGrams: 0,
      outCount: 0,
      outGrossGrams: 0,
      outGemGrams: 0,
    });

    const setupClasses = masterCategories
      .filter((c) => c.category_group === 'GOLD_CLASS' && c.is_active)
      .slice()
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));

    const classMeta = new Map<
      string,
      { code: string; nameMm: string; nameEn: string; sort: number }
    >();

    if (setupClasses.length > 0) {
      for (const c of setupClasses) {
        const code = String(c.code || '').toUpperCase();
        if (!code) continue;
        classMeta.set(code, {
          code,
          nameMm: c.name_mm || code,
          nameEn: c.name_en || code,
          sort: Number(c.sort_order || 0),
        });
      }
    } else {
      Object.entries(PURITY_LABELS).forEach(([code, label], idx) => {
        classMeta.set(code, {
          code,
          nameMm: label.mm,
          nameEn: label.en,
          sort: (idx + 1) * 10,
        });
      });
    }

    const stats: Record<string, Stat> = {};
    for (const code of classMeta.keys()) stats[code] = empty();

    const ensureKey = (key: string) => {
      const k = key || 'OTHER';
      if (!stats[k]) {
        stats[k] = empty();
        if (!classMeta.has(k)) {
          const label = PURITY_LABELS[k as keyof typeof PURITY_LABELS];
          classMeta.set(k, {
            code: k,
            nameMm: label?.mm || k,
            nameEn: label?.en || k,
            sort: 9000 + classMeta.size,
          });
        }
      }
      return k;
    };

    const addIn = (
      rawKey: string,
      grossGrams: number,
      gemGrams: number,
      before: boolean
    ) => {
      const key = ensureKey(rawKey);
      const gg = Number(grossGrams) || 0;
      const mg = Number(gemGrams) || 0;
      if (before) {
        stats[key].openingGrossGrams += gg;
        stats[key].openingGemGrams += mg;
        stats[key].openingCount += 1;
      } else {
        stats[key].inCount += 1;
        stats[key].inGrossGrams += gg;
        stats[key].inGemGrams += mg;
      }
    };

    const addOut = (
      rawKey: string,
      grossGrams: number,
      gemGrams: number,
      before: boolean
    ) => {
      const key = ensureKey(rawKey);
      const gg = Number(grossGrams) || 0;
      const mg = Number(gemGrams) || 0;
      if (before) {
        stats[key].openingGrossGrams -= gg;
        stats[key].openingGemGrams -= mg;
        stats[key].openingCount -= 1;
      } else {
        stats[key].outCount += 1;
        stats[key].outGrossGrams += gg;
        stats[key].outGemGrams += mg;
      }
    };

    const inventoryById = new Map<string, InventoryItem>();
    for (const item of inventory) {
      inventoryById.set(item.id, item);
    }

    // Stock-in movements from inventory created_at
    for (const item of inventory) {
      const day = toDayISO(item.created_at);
      if (!day) continue;
      const key = resolveGoldClassKey(item.purity, item.item_type);
      const { grossGrams, gemGrams } = inventoryItemWeights(item);
      if (day < from) addIn(key, grossGrams, gemGrams, true);
      else if (day >= from && day <= to) addIn(key, grossGrams, gemGrams, false);
    }

    // Outflows from SALE / SHOP_OUT / EXCHANGE (new sold lines)
    for (const t of transactions) {
      const type = String(t.transaction_type || '').toUpperCase();
      if (type !== 'SALE' && type !== 'SHOP_OUT' && type !== 'EXCHANGE') continue;
      const day = toDayISO(t.created_at);
      if (!day) continue;
      const before = day < from;
      const inRange = day >= from && day <= to;
      if (!before && !inRange) continue;

      for (const line of t.items || []) {
        if (type === 'EXCHANGE' && String(line.line_role || '').toUpperCase() === 'TRADE_IN') {
          continue;
        }
        // Only inventory-linked lines affect stock (orphan sales without item_id stay out of this report)
        const linkedId = String(line.item_id || '').trim();
        if (!linkedId) continue;

        const linkedInv = inventoryById.get(linkedId);
        const key = resolveGoldClassKey(
          linkedInv?.purity || line.purity,
          linkedInv?.item_type || line.item_type
        );
        if (linkedInv) {
          const { grossGrams, gemGrams } = inventoryItemWeights(linkedInv);
          addOut(key, grossGrams, gemGrams, before);
        } else {
          const isThai = isThaiGoldClass(line.purity, line.item_type);
          const unit = Number(line.thai_weight_unit || 0);
          const grossGrams =
            isThai && unit > 0
              ? Number(unit.toFixed(3))
              : Number(
                  kpyToGrams(
                    line.weight || line.net_weight || { kyat: 0, pae: 0, yway: 0 },
                    kyatToGrams
                  ).toFixed(3)
                );
          const gemGrams = isThai
            ? 0
            : Number(
                kpyToGrams(
                  line.gemstone_weight || { kyat: 0, pae: 0, yway: 0 },
                  kyatToGrams
                ).toFixed(3)
              );
          addOut(key, grossGrams, gemGrams, before);
        }
      }
    }

    // Outflows: inventory sent to goldsmith
    for (const j of goldsmithJobs) {
      if (j.source_type !== 'INVENTORY' && !j.inventory_item_id) continue;
      const day = toDayISO(j.sent_at || j.created_at);
      if (!day) continue;
      const before = day < from;
      const inRange = day >= from && day <= to;
      if (!before && !inRange) continue;
      const inv = j.inventory_item_id ? inventoryById.get(j.inventory_item_id) : undefined;
      const key = resolveGoldClassKey(
        inv?.purity || j.purity || j.source_purity,
        inv?.item_type || j.item_type
      );
      if (inv) {
        const { grossGrams, gemGrams } = inventoryItemWeights(inv);
        addOut(key, grossGrams, gemGrams, before);
      } else {
        const grams = Number(Number(j.source_grams || 0).toFixed(3));
        addOut(key, grams, 0, before);
      }
    }

    const orderedKeys = Array.from(classMeta.values())
      .sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code))
      .map((m) => m.code);

    const rows = orderedKeys
      .map((key) => {
        const meta = classMeta.get(key)!;
        const s = stats[key] || empty();
        const openingGrossGrams = Number(Math.max(0, s.openingGrossGrams).toFixed(3));
        const openingGemGrams = Number(Math.max(0, s.openingGemGrams).toFixed(3));
        const openingCount = Math.max(0, s.openingCount);
        const inGrossGrams = Number(s.inGrossGrams.toFixed(3));
        const inGemGrams = Number(s.inGemGrams.toFixed(3));
        const outGrossGrams = Number(s.outGrossGrams.toFixed(3));
        const outGemGrams = Number(s.outGemGrams.toFixed(3));
        const balanceGrossGrams = Number(
          Math.max(0, openingGrossGrams + inGrossGrams - outGrossGrams).toFixed(3)
        );
        const balanceGemGrams = Number(
          Math.max(0, openingGemGrams + inGemGrams - outGemGrams).toFixed(3)
        );
        const balanceCount = Math.max(0, openingCount + s.inCount - s.outCount);
        return {
          key,
          nameMm: meta.nameMm,
          nameEn: meta.nameEn,
          badgeClass:
            'bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200 border border-amber-300 dark:border-amber-800',
          openingCount,
          openingGrossGrams,
          openingGemGrams,
          inCount: s.inCount,
          inGrossGrams,
          inGemGrams,
          outCount: s.outCount,
          outGrossGrams,
          outGemGrams,
          balanceCount,
          balanceGrossGrams,
          balanceGemGrams,
        };
      })
      .filter(
        (r) =>
          r.openingCount > 0 ||
          r.inCount > 0 ||
          r.outCount > 0 ||
          r.balanceCount > 0 ||
          r.openingGrossGrams > 0 ||
          r.inGrossGrams > 0 ||
          r.outGrossGrams > 0 ||
          r.balanceGrossGrams > 0
      );

    const totals = rows.reduce(
      (acc, r) => {
        acc.openingCount += r.openingCount;
        acc.openingGrossGrams += r.openingGrossGrams;
        acc.openingGemGrams += r.openingGemGrams;
        acc.inCount += r.inCount;
        acc.inGrossGrams += r.inGrossGrams;
        acc.inGemGrams += r.inGemGrams;
        acc.outCount += r.outCount;
        acc.outGrossGrams += r.outGrossGrams;
        acc.outGemGrams += r.outGemGrams;
        acc.balanceCount += r.balanceCount;
        acc.balanceGrossGrams += r.balanceGrossGrams;
        acc.balanceGemGrams += r.balanceGemGrams;
        return acc;
      },
      {
        openingCount: 0,
        openingGrossGrams: 0,
        openingGemGrams: 0,
        inCount: 0,
        inGrossGrams: 0,
        inGemGrams: 0,
        outCount: 0,
        outGrossGrams: 0,
        outGemGrams: 0,
        balanceCount: 0,
        balanceGrossGrams: 0,
        balanceGemGrams: 0,
      }
    );

    return {
      from,
      to,
      rows,
      totals: {
        openingCount: totals.openingCount,
        openingGrossGrams: Number(totals.openingGrossGrams.toFixed(3)),
        openingGemGrams: Number(totals.openingGemGrams.toFixed(3)),
        inCount: totals.inCount,
        inGrossGrams: Number(totals.inGrossGrams.toFixed(3)),
        inGemGrams: Number(totals.inGemGrams.toFixed(3)),
        outCount: totals.outCount,
        outGrossGrams: Number(totals.outGrossGrams.toFixed(3)),
        outGemGrams: Number(totals.outGemGrams.toFixed(3)),
        balanceCount: totals.balanceCount,
        balanceGrossGrams: Number(totals.balanceGrossGrams.toFixed(3)),
        balanceGemGrams: Number(totals.balanceGemGrams.toFixed(3)),
      },
    };
  }, [
    inventory,
    transactions,
    goldsmithJobs,
    masterCategories,
    summaryFrom,
    summaryTo,
    kyatToGrams,
  ]);

  const inventorySummaryByOrigin = useMemo(() => {
    type Row = (typeof inventoryDateSummary.rows)[number];
    const emptyTotals = {
      openingCount: 0,
      openingGrossGrams: 0,
      openingGemGrams: 0,
      inCount: 0,
      inGrossGrams: 0,
      inGemGrams: 0,
      outCount: 0,
      outGrossGrams: 0,
      outGemGrams: 0,
      balanceCount: 0,
      balanceGrossGrams: 0,
      balanceGemGrams: 0,
    };
    const sumRows = (rows: Row[]) =>
      rows.reduce(
        (acc, r) => {
          acc.openingCount += r.openingCount;
          acc.openingGrossGrams += r.openingGrossGrams;
          acc.openingGemGrams += r.openingGemGrams;
          acc.inCount += r.inCount;
          acc.inGrossGrams += r.inGrossGrams;
          acc.inGemGrams += r.inGemGrams;
          acc.outCount += r.outCount;
          acc.outGrossGrams += r.outGrossGrams;
          acc.outGemGrams += r.outGemGrams;
          acc.balanceCount += r.balanceCount;
          acc.balanceGrossGrams += r.balanceGrossGrams;
          acc.balanceGemGrams += r.balanceGemGrams;
          return acc;
        },
        { ...emptyTotals }
      );

    const myanmarRows = inventoryDateSummary.rows.filter((r) => !isThaiGoldClass(r.key));
    const thaiRows = inventoryDateSummary.rows.filter((r) => isThaiGoldClass(r.key));
    const roundTotals = (t: typeof emptyTotals) => ({
      ...t,
      openingGrossGrams: Number(t.openingGrossGrams.toFixed(3)),
      openingGemGrams: Number(t.openingGemGrams.toFixed(3)),
      inGrossGrams: Number(t.inGrossGrams.toFixed(3)),
      inGemGrams: Number(t.inGemGrams.toFixed(3)),
      outGrossGrams: Number(t.outGrossGrams.toFixed(3)),
      outGemGrams: Number(t.outGemGrams.toFixed(3)),
      balanceGrossGrams: Number(t.balanceGrossGrams.toFixed(3)),
      balanceGemGrams: Number(t.balanceGemGrams.toFixed(3)),
    });

    return {
      myanmar: { rows: myanmarRows, totals: roundTotals(sumRows(myanmarRows)) },
      thai: { rows: thaiRows, totals: roundTotals(sumRows(thaiRows)) },
    };
  }, [inventoryDateSummary, isThaiGoldClass]);

  /** Continuous vertical lines for Myanmar / Thai summary tables. */
  useLayoutEffect(() => {
    const measureOne = (
      table: HTMLTableElement | null,
      setLines: (xs: number[]) => void
    ) => {
      if (!table) {
        setLines([]);
        return;
      }
      const row = table.querySelector('tbody tr') || table.querySelector('tfoot tr');
      if (!row) {
        setLines([]);
        return;
      }
      const cells = Array.from(row.querySelectorAll('th, td'));
      const isFooter = row.parentElement?.tagName === 'TFOOT';
      const rightEdgeIndices = isFooter ? [0, 3, 6, 9] : [1, 4, 7, 10];
      const tableLeft = table.getBoundingClientRect().left;
      setLines(
        rightEdgeIndices
          .map((i) => cells[i])
          .filter(Boolean)
          .map((el) => Math.round(el.getBoundingClientRect().right - tableLeft))
      );
    };

    const measure = () => {
      measureOne(myanmarSummaryTableRef.current, setMyanmarSummaryVLines);
      measureOne(thaiSummaryTableRef.current, setThaiSummaryVLines);
    };

    measure();
    const ro = new ResizeObserver(measure);
    if (myanmarSummaryTableRef.current) ro.observe(myanmarSummaryTableRef.current);
    if (thaiSummaryTableRef.current) ro.observe(thaiSummaryTableRef.current);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [
    inventorySummaryByOrigin.myanmar.rows.length,
    inventorySummaryByOrigin.thai.rows.length,
    language,
    section,
  ]);

  /** Myanmar: ရွှေတန်ဖိုး + စုစုပေါင်းလက်ခ + ကျောက်ဖိုးစုစုပေါင်း */
  const myanmarItemEstimatedValue = (item: InventoryItem): number => {
    const craftTotal =
      Number(item.craftsmanship_fee || 0) + Number(item.craftsmanship_profit_fee || 0);
    const stoneTotal =
      Number(item.stone_price || 0) + Number(item.stone_profit_price || 0);
    const pure16 =
      goldPrices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 5750000;
    return estimateSellingPrice({
      purity: item.purity,
      itemType: item.item_type,
      netWeight: {
        kyat: item.net_weight_kyat,
        pae: item.net_weight_pae,
        yway: item.net_weight_yway,
      },
      thaiWeightUnit: null,
      craftsmanshipFee: craftTotal,
      stonePrice: stoneTotal,
      pricePerKyat16Pe: pure16,
      specificSellPrice: getLivePriceForPurity(item.purity),
    });
  };

  const displayEstimatedValue = (item: InventoryItem): number => {
    const isThai = isThaiGoldClass(item.purity, item.item_type);
    if (isThai) {
      const grams = Number(item.thai_weight_unit || 0);
      if (grams > 0) {
        const craftBahtStored =
          Number(item.craftsmanship_fee_baht || 0) +
          Number(item.craftsmanship_profit_fee_baht || 0);
        const craftMmkStored =
          Number(item.craftsmanship_fee || 0) + Number(item.craftsmanship_profit_fee || 0);
        const itemRate = Number(item.baht_mmk_rate) > 0 ? Number(item.baht_mmk_rate) : sellRate;
        const craftBaht =
          craftBahtStored > 0 || craftMmkStored === 0
            ? craftBahtStored
            : mmkToBahtFromSell(craftMmkStored, itemRate);
        const calc = calculateThaiGoldPrice(grams, thaiBahtRate, craftBaht);
        return Math.round(bahtToMmk(calc.totalPrice, sellRate));
      }
      return item.selling_price_estimated;
    }
    return myanmarItemEstimatedValue(item);
  };

  // Filter — From defaults to first stock-in day (no need to remember open date)
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedPurity, setSelectedPurity] = useState<string>('ALL');
  const [invDateFrom, setInvDateFrom] = useState<string>('');
  const [invDateTo, setInvDateTo] = useState<string>(() => todayISO());
  const [invDateDefaultsReady, setInvDateDefaultsReady] = useState(false);
  const [searchResetTick, setSearchResetTick] = useState<number>(0);

  const earliestStockInDate = useMemo(() => {
    let min = '';
    for (const item of inventory) {
      if (item.status !== 'IN_STOCK') continue;
      const d = toDayISO(item.created_at);
      if (!d) continue;
      if (!min || d < min) min = d;
    }
    return min;
  }, [inventory]);

  useEffect(() => {
    if (invDateDefaultsReady) return;
    if (!earliestStockInDate) return;
    setInvDateFrom(earliestStockInDate);
    setInvDateTo(todayISO());
    setInvDateDefaultsReady(true);
  }, [earliestStockInDate, invDateDefaultsReady]);

  const handleResetInventoryFilters = () => {
    setSelectedCategory('ALL');
    setSelectedPurity('ALL');
    setInvDateFrom(earliestStockInDate || todayISO());
    setInvDateTo(todayISO());
    setSearchResetTick((t) => t + 1);
  };

  // Add/Edit Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);

  // Barcode Tag Preview Modal
  const [tagItem, setTagItem] = useState<InventoryItem | null>(null);

  // Form State
  const [formBarcode, setFormBarcode] = useState('');
  const [formNameMM, setFormNameMM] = useState('');
  const [formCategory, setFormCategory] = useState<string>('NECKLACE');
  const [formItemType, setFormItemType] = useState<ItemType>('MYANMAR_GOLD');
  const [formPurity, setFormPurity] = useState<GoldPurity>('MEELIN');


  // Weight tracking: Gross / Gemstone / Wastage (Myanmar) or Thai grams
  const [formGrossGrams, setFormGrossGrams] = useState<number>(0);
  const [formGrossKyat, setFormGrossKyat] = useState<number>(0);
  const [formGrossPae, setFormGrossPae] = useState<number>(0);
  const [formGrossYway, setFormGrossYway] = useState<number>(0);
  const [formGemGrams, setFormGemGrams] = useState<number>(0);
  const [formGemKyat, setFormGemKyat] = useState<number>(0);
  const [formGemPae, setFormGemPae] = useState<number>(0);
  const [formGemYway, setFormGemYway] = useState<number>(0);
  const [formCraftDedGrams, setFormCraftDedGrams] = useState<number>(0);
  const [formCraftDedPae, setFormCraftDedPae] = useState<number>(0);
  const [formCraftDedYway, setFormCraftDedYway] = useState<number>(0);
  const [formProfitDedGrams, setFormProfitDedGrams] = useState<number>(0);
  const [formProfitDedPae, setFormProfitDedPae] = useState<number>(0);
  const [formProfitDedYway, setFormProfitDedYway] = useState<number>(0);
  const [formThaiGrams, setFormThaiGrams] = useState<number>(0);
  const [showCustomThaiGram, setShowCustomThaiGram] = useState(false);
  const [formCraftsmanship, setFormCraftsmanship] = useState<number>(0);
  const [formCraftProfit, setFormCraftProfit] = useState<number>(0);
  const [formStonePrice, setFormStonePrice] = useState<number>(0);
  const [formStoneProfit, setFormStoneProfit] = useState<number>(0);
  /** Thai gold only: identical units share one barcode */
  const [formQty, setFormQty] = useState<number>(1);

  const isThaiEntry = isThaiGoldClass(formPurity, formItemType);

  const goldClassCategories = useMemo(() => {
    const active = masterCategories
      .filter((c) => c.category_group === 'GOLD_CLASS' && c.is_active)
      .slice()
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
    if (active.length > 0) return active;
    return Object.entries(PURITY_LABELS).map(([code, lbl], idx) => ({
      id: code,
      code,
      name_mm: lbl.mm,
      name_en: lbl.en,
      category_group: 'GOLD_CLASS' as const,
      gold_origin: code === 'THAI_GOLD' ? 'THAI_GOLD' : 'MYANMAR_GOLD',
      sort_order: (idx + 1) * 10,
      is_active: true,
    }));
  }, [masterCategories]);

  const myanmarPurityOptions = useMemo(() => {
    const list = goldClassCategories.filter((c) => !isThaiGoldClass(c.code, 'MYANMAR_GOLD'));
    return list.length > 0 ? list : goldClassCategories;
  }, [goldClassCategories, isThaiGoldClass]);

  const thaiPurityOptions = useMemo(() => {
    const list = goldClassCategories.filter((c) => {
      if (c.gold_origin === 'THAI_GOLD' || c.gold_origin === 'ORIGIN_THAI') return true;
      const originRow = masterCategories.find(
        (o) =>
          o.category_group === 'GOLD_ORIGIN' &&
          (o.code === c.gold_origin || o.gold_origin === c.gold_origin)
      );
      if (originRow) return originRow.gold_origin === 'THAI_GOLD';
      return c.code === 'THAI_GOLD' || c.code === 'TH' || c.code === 'TH_SECOND';
    });
    return list.length > 0
      ? list
      : [
          {
            id: 'THAI_GOLD',
            code: 'THAI_GOLD',
            name_mm: 'TH',
            name_en: 'TH',
            category_group: 'GOLD_CLASS' as const,
            gold_origin: 'THAI_GOLD',
            sort_order: 90,
            is_active: true,
          },
        ];
  }, [goldClassCategories, masterCategories]);

  const getPurityDisplay = (code: string) => {
    const found = masterCategories.find(
      (c) => c.category_group === 'GOLD_CLASS' && c.code === code
    );
    if (found) return language === 'MM' ? found.name_mm : found.name_en || found.name_mm;
    const fallback = PURITY_LABELS[code as keyof typeof PURITY_LABELS];
    if (fallback) return language === 'MM' ? fallback.mm : fallback.en;
    return code;
  };

  // Product category list from Master Setup (excludes gold purities/classes) with fallbacks
  const activeProductCats = masterCategories.filter(
    (c) => c.is_active && ((c.category_group || 'PRODUCT') === 'PRODUCT' || c.category_group === 'OTHER')
  );
  const CATEGORIES =
    activeProductCats.length > 0
      ? activeProductCats.map((c) => ({
          id: c.code,
          mm: c.name_mm,
          en: c.name_en,
          group: c.category_group || 'PRODUCT',
        }))
      : [
          { id: 'NECKLACE', mm: 'ဆွဲကြိုး', en: 'Necklace', group: 'PRODUCT' },
          { id: 'RING', mm: 'လက်စွပ်', en: 'Ring', group: 'PRODUCT' },
          { id: 'BRACELET', mm: 'လက်ကောက်', en: 'Bracelet', group: 'PRODUCT' },
          { id: 'EARRING', mm: 'နားကပ်', en: 'Earrings', group: 'PRODUCT' },
          { id: 'PENDANT', mm: 'ဆွဲသီး', en: 'Pendant', group: 'PRODUCT' },
          { id: 'BANGLE', mm: 'ဘယက်', en: 'Bangle', group: 'PRODUCT' },
          { id: 'GOLD_BAR', mm: 'ရွှေတုံး', en: 'Gold Bar', group: 'PRODUCT' },
          { id: 'ANKLET', mm: 'ခြေချင်း', en: 'Anklet', group: 'PRODUCT' },
        ];

  const categoryGroups = ['PRODUCT', 'OTHER'] as const;

  /** Empty defaults for new Myanmar / Thai item (no sample fees or weights). */
  const resetNewItemForm = (kind: 'MYANMAR' | 'THAI' = 'MYANMAR') => {
    setEditingItemId(null);
    setFormBarcode(generateBarcode());
    setFormNameMM('');
    setFormCategory('NECKLACE');
    if (kind === 'THAI') {
      setFormItemType('THAI_GOLD');
      setFormPurity((thaiPurityOptions[0]?.code || 'THAI_GOLD') as GoldPurity);
      setFormThaiGrams(0);
      setShowCustomThaiGram(false);
      setFormGrossKyat(0);
      setFormGrossPae(0);
      setFormGrossYway(0);
      setFormGrossGrams(0);
    } else {
      setFormItemType('MYANMAR_GOLD');
      setFormPurity((myanmarPurityOptions[0]?.code || 'MEELIN') as GoldPurity);
      setFormThaiGrams(0);
      setShowCustomThaiGram(false);
      setFormGrossGrams(0);
      setFormGrossKyat(0);
      setFormGrossPae(0);
      setFormGrossYway(0);
    }
    setFormGemGrams(0);
    setFormGemKyat(0);
    setFormGemPae(0);
    setFormGemYway(0);
    setFormCraftDedGrams(0);
    setFormCraftDedPae(0);
    setFormCraftDedYway(0);
    setFormProfitDedGrams(0);
    setFormProfitDedPae(0);
    setFormProfitDedYway(0);
    setFormCraftsmanship(0);
    setFormCraftProfit(0);
    setFormStonePrice(0);
    setFormStoneProfit(0);
    setFormQty(1);
  };

  // Open modal for new item (Myanmar or Thai)
  const openNewItemModal = (kind: 'MYANMAR' | 'THAI' = 'MYANMAR') => {
    resetNewItemForm(kind);
    setIsModalOpen(true);
  };

  // Open modal for editing
  const openEditModal = (item: InventoryItem) => {
    setEditingItemId(item.id);
    setFormBarcode(item.barcode);
    setFormNameMM(item.name_mm || item.name || '');
    setFormCategory(
      item.category && item.category !== 'THAI_GOLD' ? item.category : 'NECKLACE'
    );
    setFormItemType(item.item_type);
    setFormPurity(item.purity);
    setFormGrossKyat(item.weight_kyat);
    setFormGrossPae(item.weight_pae);
    setFormGrossYway(item.weight_yway);
    setFormGrossGrams(
      kpyToGrams(
        { kyat: item.weight_kyat, pae: item.weight_pae, yway: item.weight_yway },
        kyatToGrams
      )
    );
    setFormGemKyat(item.gemstone_weight_kyat || 0);
    setFormGemPae(item.gemstone_weight_pae || 0);
    setFormGemYway(item.gemstone_weight_yway || 0);
    setFormGemGrams(
      kpyToGrams(
        {
          kyat: item.gemstone_weight_kyat || 0,
          pae: item.gemstone_weight_pae || 0,
          yway: item.gemstone_weight_yway || 0,
        },
        kyatToGrams
      )
    );
    const craftP = item.craft_deduction_pae ?? item.deduction_pae ?? 0;
    const craftY = item.craft_deduction_yway ?? item.deduction_yway ?? 0;
    const profitP = item.profit_deduction_pae ?? 0;
    const profitY = item.profit_deduction_yway ?? 0;
    setFormCraftDedPae(craftP);
    setFormCraftDedYway(craftY);
    setFormCraftDedGrams(kpyToGrams({ kyat: 0, pae: craftP, yway: craftY }, kyatToGrams));
    setFormProfitDedPae(profitP);
    setFormProfitDedYway(profitY);
    setFormProfitDedGrams(kpyToGrams({ kyat: 0, pae: profitP, yway: profitY }, kyatToGrams));
    const isThaiItem = isThaiGoldClass(item.purity, item.item_type);
    const thaiG = isThaiItem ? Number(item.thai_weight_unit || 15.2) : 15.2;
    setFormThaiGrams(thaiG);
    setShowCustomThaiGram(!THAI_GRAM_PRESETS.includes(thaiG as (typeof THAI_GRAM_PRESETS)[number]));
    if (isThaiItem) {
      const rate =
        Number(item.baht_mmk_rate) > 0
          ? Number(item.baht_mmk_rate)
          : resolveBahtMmkRate(shopSettings);
      const craftBaht = Number(item.craftsmanship_fee_baht);
      const craftProfitBaht = Number(item.craftsmanship_profit_fee_baht);
      setFormCraftsmanship(
        craftBaht > 0
          ? Math.round(craftBaht)
          : Math.round(mmkToBahtFromSell(Number(item.craftsmanship_fee || 0), rate))
      );
      setFormCraftProfit(
        craftProfitBaht > 0
          ? Math.round(craftProfitBaht)
          : Math.round(mmkToBahtFromSell(Number(item.craftsmanship_profit_fee || 0), rate))
      );
      setFormStonePrice(0);
      setFormStoneProfit(0);
    } else {
      setFormCraftsmanship(Number(item.craftsmanship_fee || 0));
      setFormCraftProfit(Number(item.craftsmanship_profit_fee || 0));
      setFormStonePrice(Number(item.stone_price || 0));
      setFormStoneProfit(Number(item.stone_profit_price || 0));
    }
    setFormQty(1);
    setIsModalOpen(true);
  };

  const applyGrossFromGrams = (grams: number) => {
    setFormGrossGrams(grams);
    const kpy = gramsToKpy(grams, kyatToGrams);
    setFormGrossKyat(kpy.kyat);
    setFormGrossPae(kpy.pae);
    setFormGrossYway(kpy.yway);
  };

  const applyGrossFromKpy = (next: { kyat: number; pae: number; yway: number }) => {
    setFormGrossKyat(next.kyat);
    setFormGrossPae(next.pae);
    setFormGrossYway(next.yway);
    setFormGrossGrams(kpyToGrams(next, kyatToGrams));
  };

  const applyGemFromGrams = (grams: number) => {
    setFormGemGrams(grams);
    const kpy = gramsToKpy(grams, kyatToGrams);
    setFormGemKyat(kpy.kyat);
    setFormGemPae(kpy.pae);
    setFormGemYway(kpy.yway);
  };

  const applyGemFromKpy = (next: { kyat: number; pae: number; yway: number }) => {
    setFormGemKyat(next.kyat);
    setFormGemPae(next.pae);
    setFormGemYway(next.yway);
    setFormGemGrams(kpyToGrams(next, kyatToGrams));
  };

  const applyPaeYwayFromGrams = (
    grams: number,
    setGrams: (n: number) => void,
    setPae: (n: number) => void,
    setYway: (n: number) => void
  ) => {
    setGrams(grams);
    const kpy = gramsToKpy(grams, kyatToGrams);
    setPae(kpy.kyat * KYAT_TO_PAE + kpy.pae);
    setYway(kpy.yway);
  };

  const applyGramsFromPaeYway = (
    pae: number,
    yway: number,
    setPae: (n: number) => void,
    setYway: (n: number) => void,
    setGrams: (n: number) => void
  ) => {
    setPae(pae);
    setYway(yway);
    setGrams(kpyToGrams({ kyat: 0, pae, yway }, kyatToGrams));
  };

  const applyThaiGrams = (grams: number) => {
    const g = Math.max(0, Number(grams) || 0);
    setFormThaiGrams(g);
    const thai = calculateThaiGoldPrice(g, 1, 0);
    setFormGrossKyat(thai.weightKpy.kyat);
    setFormGrossPae(thai.weightKpy.pae);
    setFormGrossYway(thai.weightKpy.yway);
    setFormGrossGrams(g);
    setFormGemGrams(0);
    setFormGemKyat(0);
    setFormGemPae(0);
    setFormGemYway(0);
    setFormCraftDedGrams(0);
    setFormCraftDedPae(0);
    setFormCraftDedYway(0);
    setFormProfitDedGrams(0);
    setFormProfitDedPae(0);
    setFormProfitDedYway(0);
  };

  const totalDedPae = formCraftDedPae + formProfitDedPae;
  const totalDedYway = formCraftDedYway + formProfitDedYway;
  const totalWasteKpy = ywayToKpy(totalDedPae * PAE_TO_YWAY + totalDedYway);
  const totalWasteGrams = Number(
    (Number(formCraftDedGrams || 0) + Number(formProfitDedGrams || 0)).toFixed(3)
  );

  const mmCraftTotal = Number(formCraftsmanship || 0) + Number(formCraftProfit || 0);
  const mmStoneTotal = Number(formStonePrice || 0) + Number(formStoneProfit || 0);

  const gemstoneKpy = { kyat: formGemKyat, pae: formGemPae, yway: formGemYway };
  const computedNet = isThaiEntry
    ? calculateThaiGoldPrice(formThaiGrams, 1, 0).weightKpy
    : calculateNetFromParts(
        { kyat: formGrossKyat, pae: formGrossPae, yway: formGrossYway },
        gemstoneKpy,
        totalDedPae,
        totalDedYway
      );

  // Compute estimated selling price (Myanmar MMK; Thai entry uses Baht then converts on save)
  const pure16Price = goldPrices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 5750000;
  const specificPurityPrice = goldPrices.find((p) => p.gold_type === formPurity)?.price_per_kyat;
  const sellRate = resolveBahtMmkRate(shopSettings);
  const thaiBahtRate = shopSettings?.thai_gold_baht || 65000;

  const thaiCraftTotalBaht = Number(formCraftsmanship || 0) + Number(formCraftProfit || 0);
  const thaiBahtBreakdown = isThaiEntry
    ? calculateThaiGoldPrice(formThaiGrams, thaiBahtRate, thaiCraftTotalBaht)
    : null;

  const estimatedTotalSelling = isThaiEntry
    ? Math.round(bahtToMmk(thaiBahtBreakdown!.totalPrice, sellRate))
    : estimateSellingPrice({
        purity: formPurity,
        itemType: formItemType,
        netWeight: computedNet,
        thaiWeightUnit: null,
        craftsmanshipFee: mmCraftTotal,
        stonePrice: mmStoneTotal,
        pricePerKyat16Pe: pure16Price,
        specificSellPrice: specificPurityPrice,
      });
  const valuation = isThaiEntry
    ? { goldAmount: thaiBahtBreakdown!.baseGoldPrice }
    : calculateGoldValuation(computedNet, formPurity, pure16Price, specificPurityPrice);

  const fmtBaht = (n: number) =>
    `${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })} ฿`;

  const formPreviewItem: InventoryItem = {
    id: editingItemId || 'preview',
    barcode: formBarcode || '000000',
    category: formCategory || (isThaiEntry ? 'THAI_GOLD' : 'NECKLACE'),
    name: formNameMM.trim() || 'Preview',
    name_mm: formNameMM.trim() || 'Preview',
    weight_kyat: Number(formGrossKyat || 0),
    weight_pae: Number(formGrossPae || 0),
    weight_yway: Number(formGrossYway || 0),
    gemstone_weight_kyat: isThaiEntry ? 0 : Number(formGemKyat || 0),
    gemstone_weight_pae: isThaiEntry ? 0 : Number(formGemPae || 0),
    gemstone_weight_yway: isThaiEntry ? 0 : Number(formGemYway || 0),
    craft_deduction_pae: isThaiEntry ? 0 : Number(formCraftDedPae || 0),
    craft_deduction_yway: isThaiEntry ? 0 : Number(formCraftDedYway || 0),
    profit_deduction_pae: isThaiEntry ? 0 : Number(formProfitDedPae || 0),
    profit_deduction_yway: isThaiEntry ? 0 : Number(formProfitDedYway || 0),
    deduction_pae: isThaiEntry ? 0 : totalDedPae,
    deduction_yway: isThaiEntry ? 0 : totalDedYway,
    net_weight_kyat: computedNet.kyat,
    net_weight_pae: computedNet.pae,
    net_weight_yway: computedNet.yway,
    purity: formPurity,
    item_type: isThaiEntry ? ('THAI_GOLD' as ItemType) : formItemType,
    thai_weight_unit: isThaiEntry ? formThaiGrams : undefined,
    craftsmanship_fee: isThaiEntry
      ? Math.round(bahtToMmk(Number(formCraftsmanship || 0), sellRate))
      : Math.round(Number(formCraftsmanship || 0)),
    craftsmanship_profit_fee: isThaiEntry
      ? Math.round(bahtToMmk(Number(formCraftProfit || 0), sellRate))
      : Math.round(Number(formCraftProfit || 0)),
    stone_price: isThaiEntry ? 0 : Number(formStonePrice || 0),
    stone_profit_price: isThaiEntry ? 0 : Number(formStoneProfit || 0),
    selling_price_estimated: estimatedTotalSelling,
    craftsmanship_fee_baht: isThaiEntry ? Number(formCraftsmanship || 0) : 0,
    craftsmanship_profit_fee_baht: isThaiEntry ? Number(formCraftProfit || 0) : 0,
    selling_price_baht: isThaiEntry ? Number(thaiBahtBreakdown?.totalPrice || 0) : 0,
    baht_mmk_rate: isThaiEntry ? sellRate : undefined,
    thai_gold_baht_snapshot: isThaiEntry ? thaiBahtRate : undefined,
    status: 'IN_STOCK',
    created_at: '',
  };

  // Save item
  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    // Flush NumberInput text → parent state before reading craft fees
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    await new Promise<void>((resolve) => {
      window.setTimeout(() => resolve(), 0);
    });

    const itemName = formNameMM.trim();
    if (!itemName) return;

    const craftBaht = isThaiEntry ? Number(formCraftsmanship || 0) : 0;
    const craftProfitBaht = isThaiEntry ? Number(formCraftProfit || 0) : 0;
    const sellBaht = isThaiEntry ? Number(thaiBahtBreakdown!.totalPrice || 0) : 0;
    const craftMmk = isThaiEntry
      ? Math.round(bahtToMmk(craftBaht, sellRate))
      : Math.round(Number(formCraftsmanship || 0));
    const craftProfitMmk = isThaiEntry
      ? Math.round(bahtToMmk(craftProfitBaht, sellRate))
      : Math.round(Number(formCraftProfit || 0));
    const sellMmk = isThaiEntry
      ? Math.round(bahtToMmk(sellBaht, sellRate))
      : estimatedTotalSelling;

    const thaiQty = isThaiEntry
      ? Math.max(1, Math.min(500, Math.floor(Number(formQty) || 1)))
      : 1;

    const itemPayload = {
      barcode: formBarcode || generateBarcode(),
      category: formCategory || (isThaiEntry ? 'THAI_GOLD' : 'NECKLACE'),
      name: itemName,
      name_mm: itemName,
      weight_kyat: Number(formGrossKyat || 0),
      weight_pae: Number(formGrossPae || 0),
      weight_yway: Number(formGrossYway || 0),
      gemstone_weight_kyat: isThaiEntry ? 0 : Number(formGemKyat || 0),
      gemstone_weight_pae: isThaiEntry ? 0 : Number(formGemPae || 0),
      gemstone_weight_yway: isThaiEntry ? 0 : Number(formGemYway || 0),
      craft_deduction_pae: isThaiEntry ? 0 : Number(formCraftDedPae || 0),
      craft_deduction_yway: isThaiEntry ? 0 : Number(formCraftDedYway || 0),
      profit_deduction_pae: isThaiEntry ? 0 : Number(formProfitDedPae || 0),
      profit_deduction_yway: isThaiEntry ? 0 : Number(formProfitDedYway || 0),
      deduction_pae: isThaiEntry ? 0 : totalDedPae,
      deduction_yway: isThaiEntry ? 0 : totalDedYway,
      net_weight_kyat: computedNet.kyat,
      net_weight_pae: computedNet.pae,
      net_weight_yway: computedNet.yway,
      purity: formPurity,
      item_type: isThaiEntry ? ('THAI_GOLD' as ItemType) : formItemType,
      thai_weight_unit: isThaiEntry ? formThaiGrams : undefined,
      craftsmanship_fee: craftMmk,
      craftsmanship_profit_fee: craftProfitMmk,
      stone_price: isThaiEntry ? 0 : Number(formStonePrice || 0),
      stone_profit_price: isThaiEntry ? 0 : Number(formStoneProfit || 0),
      selling_price_estimated: sellMmk,
      craftsmanship_fee_baht: isThaiEntry ? craftBaht : 0,
      craftsmanship_profit_fee_baht: isThaiEntry ? craftProfitBaht : 0,
      selling_price_baht: isThaiEntry ? sellBaht : 0,
      baht_mmk_rate: isThaiEntry ? sellRate : undefined,
      thai_gold_baht_snapshot: isThaiEntry ? thaiBahtRate : undefined,
      status: (editingItemId
        ? inventory.find((i) => i.id === editingItemId)?.status || 'IN_STOCK'
        : 'IN_STOCK') as InventoryItem['status'],
      ...(isThaiEntry && !editingItemId ? { quantity: thaiQty } : {}),
    };

    const wasEdit = Boolean(editingItemId);
    const savedId = editingItemId;
    const entryKind: 'MYANMAR' | 'THAI' = isThaiEntry ? 'THAI' : 'MYANMAR';
    try {
      if (savedId) {
        await updateInventoryItem(savedId, itemPayload);
      } else {
        await addInventoryItem(itemPayload);
      }
      setIsModalOpen(false);
      resetNewItemForm(entryKind);
      await dialog.alert({
        title: language === 'MM' ? 'အောင်မြင်ပါသည်' : 'Success',
        message: wasEdit
          ? language === 'MM'
            ? 'ပစ္စည်း ပြင်ဆင်ပြီးပါပြီ'
            : 'Item updated'
          : isThaiEntry && thaiQty > 1
            ? language === 'MM'
              ? `ထိုင်းရွှေ ${thaiQty} ခု သိမ်းပြီးပါပြီ (ဘားကုဒ် တစ်ခုတည်း)`
              : `Saved ${thaiQty} Thai units (shared barcode)`
            : language === 'MM'
              ? 'ပစ္စည်း သိမ်းပြီးပါပြီ'
              : 'Item saved',
        variant: 'success',
      });
    } catch (err) {
      await dialog.alert({
        title: language === 'MM' ? 'မအောင်မြင်ပါ' : 'Failed',
        message: err instanceof Error ? err.message : 'Save failed',
        variant: 'error',
      });
    }
  };

  // Filtered inventory list (only IN_STOCK units remain in active inventory; sold/out items leave immediately)
  const filteredItems = inventory.filter((item) => {
    if (item.status !== 'IN_STOCK') return false;

    const matchesCategory =
      selectedCategory === 'ALL' ||
      item.category === selectedCategory ||
      (selectedCategory === 'THAI_GOLD' &&
        (item.item_type === 'THAI_GOLD' || item.purity === 'THAI_GOLD'));
    const matchesPurity = selectedPurity === 'ALL' || item.purity === selectedPurity;

    let fromDay = invDateFrom || '';
    let toDay = invDateTo || '';
    if (fromDay && toDay && fromDay > toDay) {
      const tmp = fromDay;
      fromDay = toDay;
      toDay = tmp;
    }
    const itemDay = toDayISO(item.created_at);
    const matchesDate =
      (!fromDay && !toDay) ||
      (Boolean(itemDay) &&
        (!fromDay || itemDay >= fromDay) &&
        (!toDay || itemDay <= toDay));

    return matchesCategory && matchesPurity && matchesDate;
  });

  const [inventoryGoldTab, setInventoryGoldTab] = useState<'MYANMAR' | 'THAI'>('MYANMAR');

  /** Myanmar stays 1 row = 1 unit (no +Qty); Thai identical barcodes collapse to one row with +Qty */
  type InventoryListRow = InventoryItem & { listQty: number };

  const myanmarListRows = useMemo((): InventoryListRow[] => {
    const rows: InventoryListRow[] = [];
    for (const item of filteredItems) {
      if (item.status !== 'IN_STOCK') continue;
      const isThai = isThaiGoldClass(item.purity, item.item_type);
      if (isThai) continue;
      rows.push({
        ...item,
        listQty: 1,
        status: 'IN_STOCK',
      });
    }
    return rows;
  }, [filteredItems, isThaiGoldClass]);

  const thaiListRows = useMemo((): InventoryListRow[] => {
    const thaiByBarcode = new Map<string, InventoryItem[]>();
    for (const item of filteredItems) {
      const isThai = isThaiGoldClass(item.purity, item.item_type);
      if (!isThai) continue;
      const key = String(item.barcode || '').trim().toLowerCase() || `id:${item.id}`;
      const list = thaiByBarcode.get(key) || [];
      list.push(item);
      thaiByBarcode.set(key, list);
    }

    const rows: InventoryListRow[] = [];
    for (const units of thaiByBarcode.values()) {
      const inStock = units.filter((u) => u.status === 'IN_STOCK');
      if (inStock.length === 0) continue;
      const sample = inStock[0];
      rows.push({
        ...sample,
        listQty: inStock.length,
        status: 'IN_STOCK',
      });
    }
    return rows;
  }, [filteredItems, isThaiGoldClass]);

  const thaiTotalUnits = useMemo(
    () => thaiListRows.reduce((sum, r) => sum + (r.listQty || 0), 0),
    [thaiListRows]
  );

  const inventoryListRows = useMemo(
    (): InventoryListRow[] =>
      inventoryGoldTab === 'MYANMAR' ? myanmarListRows : thaiListRows,
    [inventoryGoldTab, myanmarListRows, thaiListRows]
  );

  const [addQtyItem, setAddQtyItem] = useState<InventoryListRow | null>(null);
  const [addQtyCount, setAddQtyCount] = useState<number>(1);
  const [addingQty, setAddingQty] = useState<boolean>(false);

  const openAddQtyModal = (item: InventoryListRow) => {
    setAddQtyItem(item);
    setAddQtyCount(1);
  };

  const handleConfirmAddQty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addQtyItem) return;
    const qty = Math.max(1, Math.min(500, Math.floor(Number(addQtyCount) || 0)));
    if (!(qty > 0)) return;
    setAddingQty(true);
    try {
      await addInventoryQuantity(addQtyItem.id, qty);
      const targetName = addQtyItem.name_mm || addQtyItem.name;
      const prevQty = addQtyItem.listQty;
      setAddQtyItem(null);
      setAddQtyCount(1);
      await dialog.alert({
        title: language === 'MM' ? 'အောင်မြင်ပါသည်' : 'Success',
        message:
          language === 'MM'
            ? `"${targetName}" အတွက် အရေအတွက် +${qty} ခု ထပ်တိုးပြီးပါပြီ (စုစုပေါင်း ${prevQty + qty} ခု)`
            : `Added +${qty} units to "${targetName}" (Total: ${prevQty + qty})`,
        variant: 'success',
      });
    } catch (err) {
      await dialog.alert({
        title: language === 'MM' ? 'မအောင်မြင်ပါ' : 'Failed',
        message: err instanceof Error ? err.message : 'Failed to add quantity',
        variant: 'error',
      });
    } finally {
      setAddingQty(false);
    }
  };

  const exportInventoryExcel = () => {
    const tabTitle =
      inventoryGoldTab === 'MYANMAR'
        ? getGoldOriginLabel('MYANMAR_GOLD')
        : getGoldOriginLabel('THAI_GOLD');
    exportToExcel({
      filename: `inventory_${inventoryGoldTab.toLowerCase()}`,
      sheetName: tabTitle,
      title:
        language === 'MM'
          ? `ရွှေထည် စာရင်း - ${tabTitle} (Inventory)`
          : `Gold Inventory Report - ${tabTitle}`,
      columns: [
        { header: 'Barcode', value: (i) => i.barcode, width: 16 },
        { header: 'Qty', value: (i) => i.listQty, width: 8 },
        { header: language === 'MM' ? 'ပစ္စည်းအမည်' : 'Product Name', value: (i) => i.name_mm || i.name, width: 24 },
        { header: 'Category', value: (i) => i.category, width: 14 },
        { header: 'Purity', value: (i) => PURITY_LABELS[i.purity]?.en || i.purity, width: 14 },
        { header: 'Type', value: (i) => i.item_type, width: 14 },
        {
          header: language === 'MM' ? 'အထည်ချိန် (g)' : 'Gross Weight (g)',
          value: (i) => {
            const isThai = i.item_type === 'THAI_GOLD' || i.purity === 'THAI_GOLD';
            if (isThai && i.thai_weight_unit) return Number(Number(i.thai_weight_unit).toFixed(3));
            return Number(
              kpyToGrams(
                { kyat: i.weight_kyat, pae: i.weight_pae, yway: i.weight_yway },
                kyatToGrams
              ).toFixed(3)
            );
          },
          width: 14,
        },
        {
          header: language === 'MM' ? 'စုစုပေါင်းအလေးချိန် (g)' : 'Total Weight (g)',
          value: (i) => {
            const isThai = i.item_type === 'THAI_GOLD' || i.purity === 'THAI_GOLD';
            if (isThai && i.thai_weight_unit) return Number(Number(i.thai_weight_unit).toFixed(3));
            return Number(
              kpyToGrams(
                { kyat: i.net_weight_kyat, pae: i.net_weight_pae, yway: i.net_weight_yway },
                kyatToGrams
              ).toFixed(3)
            );
          },
          width: 16,
        },
        {
          header: language === 'MM' ? 'အထည်ချိန်' : 'Gross Weight',
          value: (i) => formatKPYEnglish({ kyat: i.weight_kyat, pae: i.weight_pae, yway: i.weight_yway }),
          width: 16,
        },
        {
          header: language === 'MM' ? 'ရွှေချိန်စင်' : 'Net Weight',
          value: (i) =>
            formatKPYEnglish({
              kyat: i.net_weight_kyat,
              pae: i.net_weight_pae,
              yway: i.net_weight_yway,
            }),
          width: 16,
        },
        { header: language === 'MM' ? 'လက်ခ' : 'Craft Fee', value: (i) => Number(i.craftsmanship_fee || 0) + Number(i.craftsmanship_profit_fee || 0), width: 12 },
        { header: language === 'MM' ? 'ခန့်မှန်းဈေး' : 'Est. Price', value: (i) => displayEstimatedValue(i), width: 14 },
        { header: 'Status', value: (i) => i.status, width: 12 },
      ],
      rows: inventoryListRows,
    });
  };

  const buildInventoryColumns = (
    allowAddQty: boolean
  ): DataTableColumn<InventoryListRow>[] => [
      {
        id: 'barcode',
        header: language === 'MM' ? 'ဘားကုဒ်' : 'Barcode',
        slot: 'primary',
        accessor: (i) => i.barcode,
        cell: (item) => (
          <span className="font-mono text-xs font-bold">{item.barcode}</span>
        ),
      },
      {
        id: 'qty',
        header: language === 'MM' ? 'Qty' : 'Qty',
        slot: 'primary',
        accessor: (i) => i.listQty,
        align: 'center',
        cell: (item) =>
          allowAddQty ? (
            <div
              className="inline-flex items-center justify-center gap-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="font-mono font-extrabold text-[#996515] dark:text-amber-300">
                {item.listQty}
              </span>
              <button
                type="button"
                onClick={() => openAddQtyModal(item)}
                className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 transition cursor-pointer"
                title={language === 'MM' ? 'Qty ထပ်တိုးရန်' : 'Add Qty'}
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <span className="font-mono font-extrabold text-[#996515] dark:text-amber-300">
              {item.listQty}
            </span>
          ),
      },
      {
        id: 'name',
        header: language === 'MM' ? 'ပစ္စည်းအမည်' : 'Product',
        slot: 'primary',
        accessor: (i) => i.name_mm || i.name,
        cell: (item) => (
          <div className="min-w-0">
            <div className="font-semibold truncate max-w-[160px]">
              {item.name_mm || item.name}
            </div>
            <span className="text-[10px] uppercase font-bold opacity-60">
              {item.item_type === 'THAI_GOLD' || item.purity === 'THAI_GOLD'
                ? 'THAI GOLD'
                : `${item.category} • MYANMAR`}
            </span>
          </div>
        ),
      },
      {
        id: 'value',
        header: language === 'MM' ? 'ခန့်မှန်းတန်ဖိုး' : 'Est. Value',
        slot: 'primary',
        accessor: (i) => displayEstimatedValue(i),
        align: 'right',
        cell: (item) => (
          <span className="font-mono font-bold whitespace-nowrap">
            {formatMMK(displayEstimatedValue(item))}
          </span>
        ),
      },
      {
        id: 'status',
        header: language === 'MM' ? 'အခြေအနေ' : 'Status',
        slot: 'primary',
        accessor: (i) => i.status,
        align: 'center',
        cell: (item) => (
          <span
            className={`inline-flex px-2 py-0.5 rounded text-[10px] font-bold ${
              item.status === 'IN_STOCK'
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                : 'bg-gray-200 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
            }`}
          >
            {item.status === 'IN_STOCK'
              ? language === 'MM'
                ? 'ဆိုင်ရှိ'
                : 'In Stock'
              : item.status === 'WITH_GOLDSMITH'
                ? language === 'MM'
                  ? 'ပန်းထိမ်အပ်'
                  : 'At goldsmith'
                : item.status}
          </span>
        ),
      },
      {
        id: 'category',
        header: language === 'MM' ? 'အမျိုးအစား' : 'Category',
        slot: 'detail',
        accessor: (i) => {
          const cat = masterCategories.find((c) => c.code === i.category);
          return cat ? (language === 'MM' ? cat.name_mm : cat.name_en || cat.name_mm) : i.category;
        },
        cell: (item) => {
          const cat = masterCategories.find((c) => c.code === item.category);
          return cat
            ? language === 'MM'
              ? cat.name_mm
              : cat.name_en || cat.name_mm
            : item.category || '—';
        },
      },
      {
        id: 'item_type',
        header: language === 'MM' ? 'ရွှေအမျိုး' : 'Gold type',
        slot: 'detail',
        accessor: (i) => getGoldOriginForPurity(i.purity, i.item_type).label,
        cell: (item) => getGoldOriginForPurity(item.purity, item.item_type).label,
      },
      {
        id: 'purity',
        header: language === 'MM' ? 'ရွှေရည်' : 'Purity',
        slot: 'detail',
        accessor: (i) => i.purity,
        cell: (item) => (
          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-[#D4AF37]/15 text-[#996515] dark:text-[#FFD700] border border-[#D4AF37]/25 whitespace-nowrap">
            {getPurityDisplay(item.purity)}
          </span>
        ),
      },
      {
        id: 'gross_grams',
        header: language === 'MM' ? 'အထည်ချိန် (g)' : 'Gross Weight (g)',
        slot: 'detail',
        accessor: (i) => {
          const isThai = i.item_type === 'THAI_GOLD' || i.purity === 'THAI_GOLD';
          if (isThai && i.thai_weight_unit) return Number(i.thai_weight_unit);
          return kpyToGrams(
            { kyat: i.weight_kyat, pae: i.weight_pae, yway: i.weight_yway },
            kyatToGrams
          );
        },
        cell: (item) => {
          const isThai = item.item_type === 'THAI_GOLD' || item.purity === 'THAI_GOLD';
          const grams =
            isThai && item.thai_weight_unit
              ? Number(item.thai_weight_unit)
              : kpyToGrams(
                  {
                    kyat: item.weight_kyat,
                    pae: item.weight_pae,
                    yway: item.weight_yway,
                  },
                  kyatToGrams
                );
          return <span className="font-mono font-semibold">{Number(grams).toFixed(3)} g</span>;
        },
      },
      {
        id: 'grams',
        header: language === 'MM' ? 'စုစုပေါင်းအလေးချိန် (g)' : 'Total Weight (g)',
        slot: 'detail',
        accessor: (i) => {
          const isThai = i.item_type === 'THAI_GOLD' || i.purity === 'THAI_GOLD';
          if (isThai && i.thai_weight_unit) return Number(i.thai_weight_unit);
          return kpyToGrams(
            { kyat: i.net_weight_kyat, pae: i.net_weight_pae, yway: i.net_weight_yway },
            kyatToGrams
          );
        },
        cell: (item) => {
          const isThai = item.item_type === 'THAI_GOLD' || item.purity === 'THAI_GOLD';
          const grams =
            isThai && item.thai_weight_unit
              ? Number(item.thai_weight_unit)
              : kpyToGrams(
                  {
                    kyat: item.net_weight_kyat,
                    pae: item.net_weight_pae,
                    yway: item.net_weight_yway,
                  },
                  kyatToGrams
                );
          return <span className="font-mono font-semibold">{Number(grams).toFixed(3)} g</span>;
        },
      },
      {
        id: 'gross',
        header: language === 'MM' ? 'အထည်ချိန်' : 'Gross weight',
        slot: 'detail',
        accessor: (i) => `${i.weight_kyat}-${i.weight_pae}-${i.weight_yway}`,
        cell: (item) =>
          formatKPYMyanmar({
            kyat: item.weight_kyat,
            pae: item.weight_pae,
            yway: item.weight_yway,
          }),
      },
      {
        id: 'net',
        header: language === 'MM' ? 'ရွှေချိန်စင်' : 'Net weight',
        slot: 'detail',
        accessor: (i) => `${i.net_weight_kyat}-${i.net_weight_pae}-${i.net_weight_yway}`,
        cell: (item) =>
          formatKPYMyanmar({
            kyat: item.net_weight_kyat,
            pae: item.net_weight_pae,
            yway: item.net_weight_yway,
          }),
      },
      {
        id: 'craft',
        header: language === 'MM' ? 'လက်ခ' : 'Craft fee',
        slot: 'detail',
        accessor: (i) => Number(i.craftsmanship_fee || 0),
        align: 'right',
        cell: (item) => (
          <span className="font-mono whitespace-nowrap">{formatMMK(Number(item.craftsmanship_fee || 0))}</span>
        ),
      },
      {
        id: 'craft_profit',
        header: language === 'MM' ? 'အမြတ်လက်ခ' : 'Craft profit',
        slot: 'detail',
        accessor: (i) => Number(i.craftsmanship_profit_fee || 0),
        align: 'right',
        cell: (item) => (
          <span className="font-mono whitespace-nowrap">
            {formatMMK(Number(item.craftsmanship_profit_fee || 0))}
          </span>
        ),
      },
      {
        id: 'stone',
        header: language === 'MM' ? 'ကျောက်ဖိုး' : 'Stone',
        slot: 'detail',
        accessor: (i) => Number(i.stone_price || 0),
        cell: (item) => formatMMK(Number(item.stone_price || 0)),
      },
      {
        id: 'stone_profit',
        header: language === 'MM' ? 'ကျောက်အမြတ်' : 'Stone profit',
        slot: 'detail',
        accessor: (i) => Number(i.stone_profit_price || 0),
        cell: (item) => formatMMK(Number(item.stone_profit_price || 0)),
      },
      {
        id: 'craft_total',
        header: language === 'MM' ? 'လက်ခစုစုပေါင်း' : 'Craft total',
        slot: 'detail',
        accessor: (i) =>
          Number(i.craftsmanship_fee || 0) + Number(i.craftsmanship_profit_fee || 0),
        cell: (item) =>
          formatMMK(
            Number(item.craftsmanship_fee || 0) + Number(item.craftsmanship_profit_fee || 0)
          ),
      },
      {
        id: 'created',
        header: language === 'MM' ? 'ထည့်သွင်းရက်' : 'Created',
        slot: 'detail',
        accessor: (i) => i.created_at,
        cell: (item) => (
          <span className="font-mono text-[11px]">
            {item.created_at ? String(item.created_at).slice(0, 10) : '—'}
          </span>
        ),
      },
      {
        id: 'actions',
        header: language === 'MM' ? 'လုပ်ဆောင်ချက်' : 'Actions',
        slot: 'action',
        accessor: () => '',
        sortable: false,
        searchIgnore: true,
        align: 'center',
        cell: (item) => (
          <div className="flex items-center justify-center space-x-1" onClick={(e) => e.stopPropagation()}>
            {allowAddQty && (
              <button
                type="button"
                onClick={() => openAddQtyModal(item)}
                className="px-1.5 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 text-[10px] font-bold inline-flex items-center gap-0.5 transition cursor-pointer"
                title={language === 'MM' ? 'အရေအတွက် (Qty) ထပ်တိုးမည်' : 'Add Quantity'}
              >
                <Plus className="w-3 h-3" />
                <span>Qty</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTagItem(item)}
              className="p-1.5 rounded-lg text-gray-400 hover:text-[#D4AF37]"
              title="Print Barcode Tag"
            >
              <Printer className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openEditModal(item)}
              className="p-1.5 rounded-lg text-gray-400 hover:text-blue-600"
              title={language === 'MM' ? 'ပြင်မည်' : 'Edit'}
            >
              <Edit className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  const ok = await dialog.confirm({
                    title: language === 'MM' ? 'ပစ္စည်း ဖျက်မည်' : 'Delete item',
                    message:
                      item.listQty > 1
                        ? language === 'MM'
                          ? `"${item.name_mm || item.name}" (${item.listQty} ခုအနက် ၁ ခု) ကို ဖျက်မလား?`
                          : `Delete 1 of ${item.listQty} units for "${item.name_mm || item.name}"?`
                        : language === 'MM'
                          ? `"${item.name_mm || item.name}" ကို စာရင်းမှ ဖျက်မလား?`
                          : `Delete "${item.name_mm || item.name}" from inventory?`,
                    confirmLabel: language === 'MM' ? 'ဖျက်မည်' : 'Delete',
                    cancelLabel: language === 'MM' ? 'မလုပ်ပါ' : 'Cancel',
                    danger: true,
                  });
                  if (!ok) return;
                  await deleteInventoryItem(item.id);
                  await dialog.alert({
                    title: language === 'MM' ? 'အောင်မြင်ပါသည်' : 'Success',
                    message: language === 'MM' ? 'ပစ္စည်း ဖျက်ပြီးပါပြီ' : 'Item deleted',
                    variant: 'success',
                  });
                })();
              }}
              className="p-1.5 rounded-lg text-gray-400 hover:text-rose-600"
              title={language === 'MM' ? 'ဖျက်မည်' : 'Delete'}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ),
      },
    ];

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const myanmarInventoryColumns = useMemo<DataTableColumn<InventoryListRow>[]>(
    () => buildInventoryColumns(false),
    [language, deleteInventoryItem, kyatToGrams, goldPrices, getLivePriceForPurity, dialog, masterCategories, shopSettings, thaiBahtRate, sellRate]
  );

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const thaiInventoryColumns = useMemo<DataTableColumn<InventoryListRow>[]>(
    () => buildInventoryColumns(true),
    [language, deleteInventoryItem, kyatToGrams, goldPrices, getLivePriceForPurity, dialog, masterCategories, shopSettings, thaiBahtRate, sellRate]
  );

  if (section === 'summary') {
    type SummaryRow = (typeof inventoryDateSummary.rows)[number];
    type SummaryTotals = (typeof inventoryDateSummary.totals);
    const pcs = language === 'MM' ? 'ခု' : 'pcs';

    const renderOriginSummaryTable = (
      title: string,
      rows: SummaryRow[],
      totals: SummaryTotals,
      tableRef: React.RefObject<HTMLTableElement | null>,
      vLines: number[]
    ) => (
      <div className="rounded-xl bg-gradient-to-br from-amber-50 via-orange-50 to-yellow-50 dark:from-amber-950/40 dark:via-orange-950/30 dark:to-yellow-950/20 border border-amber-200 dark:border-amber-800/50 overflow-hidden shadow-xs">
        <div className="px-3 py-2.5 border-b border-amber-200/80 dark:border-amber-800/40 flex flex-wrap items-center justify-between gap-2 text-[11px] bg-amber-100/50 dark:bg-amber-950/30">
          <div className="flex items-center gap-2">
            <Scale className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
            <span className="font-bold text-amber-950 dark:text-amber-100">{title}</span>
            <span className="font-mono text-amber-700/70 dark:text-amber-300/70">
              ({formatDate(inventoryDateSummary.from)} → {formatDate(inventoryDateSummary.to)})
            </span>
          </div>
          <div className="font-mono text-amber-800 dark:text-amber-300 font-extrabold">
            {language === 'MM' ? 'လက်ကျန်' : 'Balance'}: {totals.balanceCount} {pcs} ·{' '}
            {language === 'MM' ? 'အထည်' : 'Gross'} {totals.balanceGrossGrams.toFixed(3)} g ·{' '}
            {language === 'MM' ? 'ကျောက်' : 'Gem'} {totals.balanceGemGrams.toFixed(3)} g
          </div>
        </div>

        <div className="overflow-x-auto">
          <div className="relative min-w-[1020px]">
            {vLines.map((x) => (
              <div
                key={x}
                aria-hidden
                className="pointer-events-none absolute top-0 bottom-0 z-10 w-px bg-amber-500 dark:bg-amber-400"
                style={{ left: x }}
              />
            ))}
            <table
              ref={tableRef}
              className="w-full text-[11px] text-left border-collapse border border-amber-200 dark:border-amber-800/50"
            >
              <thead>
                <tr className="bg-amber-100/70 dark:bg-amber-950/40 text-amber-900/80 dark:text-amber-200/80 border-b border-amber-200 dark:border-amber-800/40">
                  <th className="px-2.5 py-2.5 font-bold w-10" rowSpan={2}>
                    စဉ်
                  </th>
                  <th className="px-2.5 py-2.5 font-bold" rowSpan={2}>
                    {language === 'MM' ? 'ရွှေအမျိုးအစား' : 'Gold Type'}
                  </th>
                  <th className="px-2.5 py-2 font-bold text-center" colSpan={3}>
                    {language === 'MM' ? 'ဆိုင်ရှိ (မတိုင်မီ)' : 'Opening'}
                  </th>
                  <th
                    className="px-2.5 py-2 font-bold text-center text-emerald-700 dark:text-emerald-400"
                    colSpan={3}
                  >
                    {language === 'MM' ? 'အဝင်' : 'In'}
                  </th>
                  <th
                    className="px-2.5 py-2 font-bold text-center text-rose-700 dark:text-rose-400"
                    colSpan={3}
                  >
                    {language === 'MM' ? 'အထွက်' : 'Out'}
                  </th>
                  <th
                    className="px-2.5 py-2 font-bold text-center text-amber-800 dark:text-amber-300"
                    colSpan={3}
                  >
                    {language === 'MM' ? 'လက်ကျန်' : 'Balance'}
                  </th>
                </tr>
                <tr className="bg-amber-100/50 dark:bg-amber-950/30 text-amber-900/70 dark:text-amber-200/70 border-b border-amber-200 dark:border-amber-800/40 whitespace-nowrap">
                  <th className="px-2.5 py-1.5 font-bold text-right">
                    {language === 'MM' ? 'အရေအတွက်' : 'Qty'}
                  </th>
                  <th className="px-2.5 py-1.5 font-bold text-right">
                    {language === 'MM' ? 'အထည်ချိန် (g)' : 'Gross (g)'}
                  </th>
                  <th className="px-2.5 py-1.5 font-bold text-right text-purple-700 dark:text-purple-400">
                    {language === 'MM' ? 'ကျောက်ချိန် (g)' : 'Gem (g)'}
                  </th>
                  <th className="px-2.5 py-1.5 font-bold text-right text-emerald-700 dark:text-emerald-400">
                    {language === 'MM' ? 'အရေအတွက်' : 'Qty'}
                  </th>
                  <th className="px-2.5 py-1.5 font-bold text-right text-emerald-700 dark:text-emerald-400">
                    {language === 'MM' ? 'အထည်ချိန် (g)' : 'Gross (g)'}
                  </th>
                  <th className="px-2.5 py-1.5 font-bold text-right text-purple-700 dark:text-purple-400">
                    {language === 'MM' ? 'ကျောက်ချိန် (g)' : 'Gem (g)'}
                  </th>
                  <th className="px-2.5 py-1.5 font-bold text-right text-rose-700 dark:text-rose-400">
                    {language === 'MM' ? 'အရေအတွက်' : 'Qty'}
                  </th>
                  <th className="px-2.5 py-1.5 font-bold text-right text-rose-700 dark:text-rose-400">
                    {language === 'MM' ? 'အထည်ချိန် (g)' : 'Gross (g)'}
                  </th>
                  <th className="px-2.5 py-1.5 font-bold text-right text-purple-700 dark:text-purple-400">
                    {language === 'MM' ? 'ကျောက်ချိန် (g)' : 'Gem (g)'}
                  </th>
                  <th className="px-2.5 py-1.5 font-bold text-right text-amber-800 dark:text-amber-300">
                    {language === 'MM' ? 'အရေအတွက်' : 'Qty'}
                  </th>
                  <th className="px-2.5 py-1.5 font-bold text-right text-amber-800 dark:text-amber-300">
                    {language === 'MM' ? 'အထည်ချိန် (g)' : 'Gross (g)'}
                  </th>
                  <th className="px-2.5 py-1.5 font-bold text-right text-purple-700 dark:text-purple-400">
                    {language === 'MM' ? 'ကျောက်ချိန် (g)' : 'Gem (g)'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={14}
                      className="px-2.5 py-6 text-center text-amber-700/60 dark:text-amber-400/60"
                    >
                      {language === 'MM' ? 'ဤအုပ်စုတွင် ရွှေအမျိုးအစား မရှိပါ' : 'No gold types in this group'}
                    </td>
                  </tr>
                ) : (
                  rows.map((cat, idx) => (
                    <tr
                      key={cat.key}
                      className="hover:bg-amber-100/40 dark:hover:bg-amber-900/20 transition border-b border-amber-100 dark:border-amber-900/30 whitespace-nowrap"
                    >
                      <td className="px-2.5 py-2.5 font-mono text-amber-700/50 dark:text-amber-400/50">
                        {idx + 1}
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${cat.badgeClass}`}>
                          {language === 'MM' ? cat.nameMm : cat.nameEn}
                        </span>
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono text-gray-800 dark:text-gray-100">
                        {cat.openingCount} {pcs}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono text-gray-800 dark:text-gray-100">
                        {cat.openingGrossGrams.toFixed(3)} g
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono text-purple-700 dark:text-purple-400">
                        {cat.openingGemGrams.toFixed(3)} g
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono text-emerald-700 dark:text-emerald-400">
                        {cat.inCount} {pcs}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono text-emerald-700 dark:text-emerald-400">
                        {cat.inGrossGrams.toFixed(3)} g
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono text-purple-700 dark:text-purple-400">
                        {cat.inGemGrams.toFixed(3)} g
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono text-rose-700 dark:text-rose-400">
                        {cat.outCount} {pcs}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono text-rose-700 dark:text-rose-400">
                        {cat.outGrossGrams.toFixed(3)} g
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono text-purple-700 dark:text-purple-400">
                        {cat.outGemGrams.toFixed(3)} g
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono font-extrabold text-amber-800 dark:text-amber-300">
                        {cat.balanceCount} {pcs}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono font-extrabold text-amber-800 dark:text-amber-300">
                        {cat.balanceGrossGrams.toFixed(3)} g
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono font-extrabold text-purple-700 dark:text-purple-400">
                        {cat.balanceGemGrams.toFixed(3)} g
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="bg-amber-100/80 dark:bg-amber-950/50 border-t border-amber-200 dark:border-amber-800/40 font-bold whitespace-nowrap">
                  <td className="px-2.5 py-2.5 text-amber-950 dark:text-amber-100" colSpan={2}>
                    {language === 'MM' ? 'ကာလ စုစုပေါင်း' : 'Period total'}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-gray-800 dark:text-gray-100">
                    {totals.openingCount} {pcs}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-gray-800 dark:text-gray-100">
                    {totals.openingGrossGrams.toFixed(3)} g
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-purple-700 dark:text-purple-400">
                    {totals.openingGemGrams.toFixed(3)} g
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-emerald-700 dark:text-emerald-400">
                    {totals.inCount} {pcs}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-emerald-700 dark:text-emerald-400">
                    {totals.inGrossGrams.toFixed(3)} g
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-purple-700 dark:text-purple-400">
                    {totals.inGemGrams.toFixed(3)} g
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-rose-700 dark:text-rose-400">
                    {totals.outCount} {pcs}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-rose-700 dark:text-rose-400">
                    {totals.outGrossGrams.toFixed(3)} g
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-purple-700 dark:text-purple-400">
                    {totals.outGemGrams.toFixed(3)} g
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-amber-800 dark:text-amber-300">
                    {totals.balanceCount} {pcs}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-amber-800 dark:text-amber-300">
                    {totals.balanceGrossGrams.toFixed(3)} g
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono text-purple-700 dark:text-purple-400">
                    {totals.balanceGemGrams.toFixed(3)} g
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    );

    return (
      <div className="space-y-6 pb-12">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-[#1A1A1A] p-4 sm:p-5 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-xs">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500 text-white text-[10px] font-extrabold tracking-wide">
                {language === 'MM' ? 'စာရင်းချုပ်' : 'SUMMARY'}
              </span>
              <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center space-x-2">
                <Scale className="w-5 h-5 text-[#D4AF37]" />
                <span>
                  {language === 'MM' ? 'အထည်စတော့စာရင်းချုပ်' : 'Stock Summary'}
                </span>
              </h2>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {language === 'MM'
                ? 'ရွေးချယ်ရက်အပိုင်းအတွက် — Setup ရွှေအမျိုးအစား (မီးလင်း အစရှိ) အကုန်လုံးဖြင့် စတော့အဝင်၊ ရောင်း/ဆိုင်ထုတ်/ပန်းထိမ်အပ် အထွက်'
                : 'For selected date range — all Setup gold classes (Meelin, …) with stock-in vs sold / shop-out / goldsmith'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <CalendarDays className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 hidden sm:block" />
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-gray-600 dark:text-gray-300">
              <span>{language === 'MM' ? 'မှ' : 'From'}</span>
              <DateInput
                value={summaryFrom}
                onChange={setSummaryFrom}
                className="w-36 px-2.5 py-1.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] text-xs font-mono text-gray-900 dark:text-white"
              />
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-gray-600 dark:text-gray-300">
              <span>{language === 'MM' ? 'ထိ' : 'To'}</span>
              <DateInput
                value={summaryTo}
                onChange={setSummaryTo}
                className="w-36 px-2.5 py-1.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] text-xs font-mono text-gray-900 dark:text-white"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                const t = todayISO();
                setSummaryFrom(t);
                setSummaryTo(t);
              }}
              className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700 transition cursor-pointer flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{language === 'MM' ? 'Reset' : 'Reset'}</span>
            </button>
          </div>
        </div>

        <div className="space-y-4">
          {renderOriginSummaryTable(
            language === 'MM' ? 'မြန်မာရွှေ — အဝင်–အထွက်' : 'Myanmar Gold — In–Out',
            inventorySummaryByOrigin.myanmar.rows,
            inventorySummaryByOrigin.myanmar.totals,
            myanmarSummaryTableRef,
            myanmarSummaryVLines
          )}
          {renderOriginSummaryTable(
            language === 'MM' ? 'ထိုင်းရွှေ — အဝင်–အထွက်' : 'Thai Gold — In–Out',
            inventorySummaryByOrigin.thai.rows,
            inventorySummaryByOrigin.thai.totals,
            thaiSummaryTableRef,
            thaiSummaryVLines
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      
      {/* Top Header & Search Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-[#1A1A1A] p-4 sm:p-5 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-xs">
        
        <div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center space-x-2">
            <Tag className="w-5 h-5 text-[#D4AF37]" />
            <span>{language === 'MM' ? 'ရွှေထည်ပစ္စည်း စာရင်း & ဘားကုဒ်စနစ်' : 'Stock Inventory & Barcode Management'}</span>
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {language === 'MM'
              ? 'မြန်မာရွှေ — ဘားကုဒ်တစ်ခု/တစ်ထည်။ ထိုင်းရွှေ — ပုံစံတူကို Qty ဖြင့် တစ်ခါတည်းထည့်၊ ဘားကုဒ်တစ်ခုတည်း။'
              : 'Myanmar: one barcode per piece. Thai: add identical units by Qty with one shared barcode.'}
          </p>
        </div>

        <div className="flex flex-nowrap items-center gap-2 w-full lg:w-auto lg:justify-end overflow-x-auto">
          <button
            type="button"
            onClick={async () => {
              await api.revalueInventory();
              await refreshData();
            }}
            className="px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-900 text-[#996515] dark:text-amber-300 text-xs font-bold hover:bg-amber-50 dark:hover:bg-amber-950/30 transition inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            title={language === 'MM' ? 'နေ့စဉ်ဈေးဖြင့် စတော့တန်ဖိုး ပြန်တွက်မည်' : 'Revalue stock from live prices'}
          >
            <RefreshCw className="w-3.5 h-3.5 shrink-0" />
            <span>{language === 'MM' ? 'ဈေးဖြင့် ပြန်တွက်' : 'Revalue'}</span>
          </button>

          <ExcelExportButton
            language={language}
            onClick={exportInventoryExcel}
            disabled={inventoryListRows.length === 0}
            className="!py-2 !rounded-xl !text-xs !whitespace-nowrap shrink-0"
          />

          {inventoryGoldTab === 'MYANMAR' ? (
            <button
              type="button"
              onClick={() => openNewItemModal('MYANMAR')}
              className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#D4AF37] to-[#C5A059] text-white text-xs font-bold hover:opacity-95 transition shadow-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>
                {language === 'MM'
                  ? `${getGoldOriginLabel('MYANMAR_GOLD')} ထည့်မည်`
                  : `Add ${getGoldOriginLabel('MYANMAR_GOLD')}`}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openNewItemModal('THAI')}
              className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-blue-500 text-white text-xs font-bold hover:opacity-95 transition shadow-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>
                {language === 'MM'
                  ? `${getGoldOriginLabel('THAI_GOLD')} ထည့်မည်`
                  : `Add ${getGoldOriginLabel('THAI_GOLD')}`}
              </span>
            </button>
          )}
        </div>

      </div>

      {/* Nav Links: မြန်မာရွှေ | ထိုင်းရွှေ */}
      <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#1A1A1A] p-2 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-xs">
        <button
          type="button"
          onClick={() => {
            setInventoryGoldTab('MYANMAR');
            setSelectedPurity('ALL');
          }}
          className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            inventoryGoldTab === 'MYANMAR'
              ? 'bg-gradient-to-r from-[#D4AF37] to-[#C5A059] text-white shadow-sm'
              : 'text-gray-600 dark:text-gray-300 hover:bg-[#FAF8F2] dark:hover:bg-[#222222] hover:text-[#996515]'
          }`}
        >
          <Gem className="w-4 h-4 shrink-0" />
          <span>{getGoldOriginLabel('MYANMAR_GOLD')}</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-extrabold ${
              inventoryGoldTab === 'MYANMAR'
                ? 'bg-black/25 text-white'
                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
            }`}
          >
            {myanmarListRows.length} {language === 'MM' ? 'ထည်' : 'pcs'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setInventoryGoldTab('THAI');
            setSelectedPurity('ALL');
          }}
          className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            inventoryGoldTab === 'THAI'
              ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-sm'
              : 'text-gray-600 dark:text-gray-300 hover:bg-blue-50/60 dark:hover:bg-[#222222] hover:text-blue-600'
          }`}
        >
          <Layers className="w-4 h-4 shrink-0" />
          <span>{getGoldOriginLabel('THAI_GOLD')}</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-extrabold ${
              inventoryGoldTab === 'THAI'
                ? 'bg-black/25 text-white'
                : 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
            }`}
          >
            {thaiListRows.length} {language === 'MM' ? 'မျိုး' : 'SKUs'} · {thaiTotalUnits}{' '}
            {language === 'MM' ? 'ခု' : 'units'}
          </span>
        </button>
      </div>

      {/* Filter Row */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        
        {/* Category Filter */}
        <select
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#1A1A1A] dark:text-gray-200 text-xs font-medium"
        >
          <option value="ALL">{language === 'MM' ? 'အမျိုးအစားအားလုံး' : 'All Categories'}</option>
          {CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {language === 'MM' ? c.mm : c.en}
            </option>
          ))}
        </select>

        {/* Purity Filter */}
        <select
          value={selectedPurity}
          onChange={(e) => setSelectedPurity(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#1A1A1A] dark:text-gray-200 text-xs font-medium"
        >
          <option value="ALL">{language === 'MM' ? 'ရွှေရည်အားလုံး' : 'All Purities'}</option>
          {(inventoryGoldTab === 'THAI' ? thaiPurityOptions : myanmarPurityOptions).map((c) => (
            <option key={c.code} value={c.code}>
              {language === 'MM' ? c.name_mm : c.name_en || c.name_mm}
            </option>
          ))}
        </select>

        {/* Date From - To Filter */}
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-gray-600 dark:text-gray-300">
          <CalendarDays className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 hidden sm:block" />
          <span>{language === 'MM' ? 'မှ' : 'From'}</span>
          <DateInput
            value={invDateFrom}
            onChange={setInvDateFrom}
            className="w-36 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#1A1A1A] text-xs font-mono text-gray-900 dark:text-white"
          />
        </div>
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-gray-600 dark:text-gray-300">
          <span>{language === 'MM' ? 'ထိ' : 'To'}</span>
          <DateInput
            value={invDateTo}
            onChange={setInvDateTo}
            className="w-36 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#1A1A1A] text-xs font-mono text-gray-900 dark:text-white"
          />
        </div>

        {/* Reset Button (replaces In Stock dropdown) */}
        <button
          type="button"
          onClick={handleResetInventoryFilters}
          className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#1A1A1A] text-gray-700 dark:text-gray-200 hover:bg-amber-50 hover:border-amber-300 dark:hover:bg-amber-950/30 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
          title={language === 'MM' ? 'ရှာဖွေမှုများကို မူလအတိုင်း ပြန်ထားရန်' : 'Reset all filters to default'}
        >
          <RotateCcw className="w-3.5 h-3.5 text-[#D4AF37]" />
          <span>{language === 'MM' ? 'Reset' : 'Reset'}</span>
        </button>

        <span className="text-gray-400 dark:text-gray-500 ml-auto font-mono">
          {inventoryGoldTab === 'MYANMAR'
            ? `${myanmarListRows.length} ${language === 'MM' ? 'ထည်' : 'pcs'}`
            : `${thaiListRows.length} ${language === 'MM' ? 'မျိုး' : 'SKUs'} · ${thaiTotalUnits} ${
                language === 'MM' ? 'ခု' : 'units'
              }`}
        </span>
      </div>

      <DataTable
        key={`${inventoryGoldTab}-${searchResetTick}`}
        rows={inventoryListRows}
        columns={
          inventoryGoldTab === 'MYANMAR' ? myanmarInventoryColumns : thaiInventoryColumns
        }
        rowKey={(i) => i.id}
        language={language}
        searchable
        searchPlaceholder={
          language === 'MM' ? 'ဘားကုဒ် / အမည် ရှာရန်…' : 'Search barcode / name…'
        }
        getSearchText={(i) => [i.name, i.name_mm, i.barcode, i.category].join(' ')}
        resetDeps={[
          inventoryGoldTab,
          selectedCategory,
          selectedPurity,
          invDateFrom,
          invDateTo,
          searchResetTick,
        ]}
        emptyMessage={language === 'MM' ? 'ပစ္စည်းမတွေ့ပါ' : 'No inventory items'}
        maxHeightClass={false}
        rowClassName={(i) => inventoryStatusRowClass(i.status)}
      />

      {/* Add / Edit Item Modal */}
      {isModalOpen && (
        <ModalOverlay className="p-3 sm:p-5">
          <div className="bg-white dark:bg-[#1A1A1A] rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl border border-gray-200 dark:border-gray-800 overflow-hidden">
            
            <div className="flex items-center justify-between px-5 sm:px-6 py-3.5 border-b border-gray-200 dark:border-gray-800 shrink-0">
              <h3 className="font-bold text-gray-900 dark:text-white text-base flex items-center space-x-2">
                <Tag className="w-4 h-4 text-[#D4AF37]" />
                <span>
                  {editingItemId
                    ? language === 'MM'
                      ? 'ရွှေထည်ပစ္စည်း ပြင်ဆင်ရန်'
                      : 'Edit Stock Item'
                    : isThaiEntry
                      ? language === 'MM'
                        ? `${getGoldOriginLabel('THAI_GOLD')} အသစ်ထည့်သွင်းခြင်း`
                        : `Add ${getGoldOriginLabel('THAI_GOLD')} Item`
                      : language === 'MM'
                        ? `${getGoldOriginLabel('MYANMAR_GOLD')} အသစ်ထည့်သွင်းခြင်း`
                        : `Add ${getGoldOriginLabel('MYANMAR_GOLD')} Item`}
                </span>
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveItem} className="flex flex-col min-h-0 flex-1">
              <div className="overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 space-y-4 flex-1">
              
              {/* Row 1: Barcode & Category */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                    {language === 'MM' ? 'ဘားကုဒ်နံပါတ် (Barcode):' : 'Barcode ID:'}
                  </label>
                  <div className="flex space-x-1.5">
                    <input
                      type="text"
                      required
                      value={formBarcode}
                      onChange={(e) => setFormBarcode(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] dark:text-white focus:ring-2 focus:ring-[#D4AF37] focus:outline-hidden"
                    />
                    <button
                      type="button"
                      onClick={() => setFormBarcode(generateBarcode())}
                      className="px-2.5 py-2 bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 text-xs font-semibold rounded-xl hover:bg-gray-200"
                    >
                      Gen
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                    {language === 'MM' ? 'အမျိုးအစား (Category):' : 'Category:'}
                  </label>
                  <select
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] dark:text-white focus:ring-2 focus:ring-[#D4AF37] focus:outline-hidden"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {language === 'MM' ? c.mm : c.en}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Row 2: Item name (+ Thai qty) */}
              <div className={`grid grid-cols-1 gap-3 ${isThaiEntry && !editingItemId ? 'sm:grid-cols-[1fr_8rem]' : ''}`}>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                    {language === 'MM' ? 'ပစ္စည်းအမည် (ဥပမာ- နဂါးလိမ်ဆွဲကြိုး):' : 'Product name:'}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={language === 'MM' ? 'ရွှေဆွဲကြိုး' : 'Gold necklace'}
                    value={formNameMM}
                    onChange={(e) => setFormNameMM(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] dark:text-white focus:ring-2 focus:ring-[#D4AF37] focus:outline-hidden"
                  />
                </div>
                {isThaiEntry && !editingItemId && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                      {language === 'MM' ? 'အရေအတွက် (Qty)' : 'Quantity'}
                    </label>
                    <NumberInput
                      min={1}
                      max={500}
                      step={1}
                      value={formQty}
                      onChange={(v) => setFormQty(Math.max(1, Math.min(500, Math.floor(Number(v) || 1))))}
                      className="w-full px-3 py-2 text-xs font-extrabold rounded-xl border border-[#D4AF37]/50 bg-[#FAF8F2] dark:bg-[#201D17] text-[#996515] dark:text-amber-200 font-mono focus:ring-2 focus:ring-[#D4AF37] focus:outline-hidden"
                    />
                    <p className="text-[10px] text-gray-500 dark:text-gray-400 mt-1 leading-snug">
                      {language === 'MM'
                        ? 'ပုံစံ/လက်ခတူ — ဘားကုဒ် တစ်ခုတည်း'
                        : 'Same design/fees — one shared barcode'}
                    </p>
                  </div>
                )}
              </div>

              {/* Row 3: Purity + Locked gold path */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                    {language === 'MM' ? 'ရွှေရည် / အရည်အသွေး (Purity):' : 'Purity Standard:'}
                  </label>
                  <select
                    value={formPurity}
                    onChange={(e) => setFormPurity(e.target.value as GoldPurity)}
                    className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#121212] dark:text-white focus:ring-2 focus:ring-[#D4AF37] focus:outline-hidden"
                  >
                    {(isThaiEntry ? thaiPurityOptions : myanmarPurityOptions).map((c) => (
                      <option key={c.code} value={c.code}>
                        {language === 'MM' ? c.name_mm : c.name_en || c.name_mm}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                    {language === 'MM' ? 'ရွှေအမျိုးအစား:' : 'Gold type:'}
                  </label>
                  <div
                    className={`px-3 py-2 rounded-xl text-xs font-bold border ${
                      isThaiEntry
                        ? 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                        : 'bg-[#FAF8F2] dark:bg-[#201D17] border-[#D4AF37]/40 text-[#996515] dark:text-amber-300'
                    }`}
                  >
                    {getGoldOriginForPurity(
                      formPurity,
                      isThaiEntry ? 'THAI_GOLD' : 'MYANMAR_GOLD'
                    ).label}
                  </div>
                </div>
              </div>

              {/* Weight Tracking */}
              <div className="p-4 rounded-xl bg-gray-50 dark:bg-[#141414] border border-gray-200 dark:border-gray-800 space-y-3">
                {isThaiEntry ? (
                  <>
                    <div className="text-xs font-bold text-gray-800 dark:text-gray-200">
                      {language === 'MM' ? 'ထိုင်းရွှေ Gram ယူနစ်' : 'Thai Gold — Gram units'}
                    </div>
                    <div className="flex flex-col gap-3">
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          {THAI_GRAM_PRESETS.map((g) => (
                            <button
                              key={g}
                              type="button"
                              onClick={() => {
                                setShowCustomThaiGram(false);
                                applyThaiGrams(g);
                              }}
                              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${
                                !showCustomThaiGram && formThaiGrams === g
                                  ? 'bg-[#D4AF37] text-white border-transparent'
                                  : 'bg-white dark:bg-[#1A1A1A] border-gray-300 dark:border-gray-700'
                              }`}
                            >
                              {g} g
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => setShowCustomThaiGram(true)}
                            className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border border-dashed border-[#D4AF37] text-[#996515] flex items-center gap-0.5"
                          >
                            <Plus className="w-3 h-3" /> Gram
                          </button>
                        </div>
                        {(showCustomThaiGram ||
                          !(THAI_GRAM_PRESETS as readonly number[]).includes(formThaiGrams)) && (
                          <div className="max-w-[160px]">
                            <label className="text-[11px] text-gray-500 block mb-0.5">Custom Gram</label>
                              <NumberInput
                              min={0}
                              step={0.001}
                              value={formThaiGrams}
                              onChange={applyThaiGrams}
                              className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-[#D4AF37]/50 bg-white dark:bg-[#1A1A1A]"
                            />
                          </div>
                        )}
                        <div className="text-[11px] text-gray-500">
                          {language === 'MM'
                            ? `ရွေးချယ်ထား = ${formThaiGrams} g · ထိုင်းရွှေနှုန်း ${fmtBaht(thaiBahtRate)} / ကျပ်`
                            : `Selected = ${formThaiGrams} g · Thai rate ${fmtBaht(thaiBahtRate)} / kyat`}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <label className="text-[11px] font-semibold text-gray-600 block mb-0.5">
                            {language === 'MM' ? 'အရင်းလက်ခ (ဘတ်)' : 'Cost craft (฿)'}
                          </label>
                          <NumberInput
                            min={0}
                            step={1}
                            value={formCraftsmanship}
                            onChange={setFormCraftsmanship}
                            className="w-full px-3 py-2 text-sm font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A] font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-semibold text-gray-600 block mb-0.5">
                            {language === 'MM' ? 'အမြတ်လက်ခ (ဘတ်)' : 'Profit craft (฿)'}
                          </label>
                          <NumberInput
                            min={0}
                            step={1}
                            value={formCraftProfit}
                            onChange={setFormCraftProfit}
                            className="w-full px-3 py-2 text-sm font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A] font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-semibold text-gray-600 block mb-0.5">
                            {language === 'MM' ? 'စုစုပေါင်းလက်ခ (ဘတ်)' : 'Total craft (฿)'}
                          </label>
                          <input
                            type="text"
                            readOnly
                            value={fmtBaht(thaiCraftTotalBaht)}
                            className="w-full px-3 py-2 text-sm font-extrabold rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 font-mono"
                          />
                        </div>
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                        {language === 'MM' ? 'ရွှေချိန် (Net)' : 'Net Weight'}
                      </span>
                      <span className="text-sm font-extrabold text-emerald-700 dark:text-emerald-400">
                        {formThaiGrams} g
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-xs font-bold text-gray-800 dark:text-gray-200 flex items-center justify-between">
                      <span>{language === 'MM' ? '၁။ အထည်ချိန် (Gross Weight)' : '1. Gross Weight'}</span>
                      <span className="text-gray-400 font-normal">Gram · ကျပ် / ပဲ / ရွေး</span>
                    </div>
                    <div className="flex flex-wrap items-end gap-y-2">
                      <div className="w-[7.5rem]">
                        <label className="text-[11px] text-gray-500 block mb-0.5">Gram</label>
                        <NumberInput min={0} step={0.001} value={formGrossGrams} onChange={applyGrossFromGrams} className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-[#D4AF37]/50 bg-white dark:bg-[#1A1A1A]" />
                      </div>
                      <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                      <div className="hidden sm:block w-px self-stretch bg-gray-300 dark:bg-gray-600 my-1" />
                      <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                      <div className="flex flex-wrap gap-1.5">
                        <div className="w-[4.5rem]">
                          <label className="text-[11px] text-gray-500 block mb-0.5">ကျပ်</label>
                          <NumberInput tabIndex={-1} min={0} value={formGrossKyat} onChange={(v) => applyGrossFromKpy({ kyat: v, pae: formGrossPae, yway: formGrossYway })} className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]" />
                        </div>
                        <div className="w-[4.5rem]">
                          <label className="text-[11px] text-gray-500 block mb-0.5">ပဲ</label>
                          <NumberInput tabIndex={-1} min={0} max={15} value={formGrossPae} onChange={(v) => applyGrossFromKpy({ kyat: formGrossKyat, pae: v, yway: formGrossYway })} className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]" />
                        </div>
                        <div className="w-[4.5rem]">
                          <label className="text-[11px] text-gray-500 block mb-0.5">ရွေး</label>
                          <NumberInput tabIndex={-1} min={0} step={0.1} value={formGrossYway} onChange={(v) => applyGrossFromKpy({ kyat: formGrossKyat, pae: formGrossPae, yway: v })} className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]" />
                        </div>
                      </div>
                    </div>

                    <div className="border-t border-gray-200 dark:border-gray-700 pt-3">
                      <div className="text-xs font-bold text-sky-700 dark:text-sky-300 mb-2 flex items-center justify-between">
                        <span>{language === 'MM' ? '၂။ ကျောက်ချိန်' : '2. Gemstone'}</span>
                        <span className="text-gray-400 font-normal">Gram · ကျပ် / ပဲ / ရွေး</span>
                      </div>
                      <div className="flex flex-wrap items-end gap-y-2">
                        <div className="w-[7.5rem]">
                          <label className="text-[11px] text-gray-500 block mb-0.5">Gram</label>
                          <NumberInput tabIndex={-1} min={0} step={0.001} value={formGemGrams} onChange={applyGemFromGrams} className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-[#D4AF37]/50 bg-white dark:bg-[#1A1A1A]" />
                        </div>
                        <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                        <div className="hidden sm:block w-px self-stretch bg-gray-300 dark:bg-gray-600 my-1" />
                        <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                        <div className="flex flex-wrap gap-1.5">
                          <div className="w-[4.5rem]">
                            <label className="text-[11px] text-gray-500 block mb-0.5">ကျပ်</label>
                            <NumberInput tabIndex={-1} min={0} value={formGemKyat} onChange={(v) => applyGemFromKpy({ kyat: v, pae: formGemPae, yway: formGemYway })} className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]" />
                          </div>
                          <div className="w-[4.5rem]">
                            <label className="text-[11px] text-gray-500 block mb-0.5">ပဲ</label>
                            <NumberInput tabIndex={-1} min={0} value={formGemPae} onChange={(v) => applyGemFromKpy({ kyat: formGemKyat, pae: v, yway: formGemYway })} className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]" />
                          </div>
                          <div className="w-[4.5rem]">
                            <label className="text-[11px] text-gray-500 block mb-0.5">ရွေး</label>
                            <NumberInput min={0} step={0.1} value={formGemYway} onChange={(v) => applyGemFromKpy({ kyat: formGemKyat, pae: formGemPae, yway: v })} className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]" />
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="border-t border-gray-200 dark:border-gray-700 pt-3 space-y-3">
                      <div className="text-xs font-bold text-rose-600 dark:text-rose-400">
                        {language === 'MM' ? '၃။ အလျော့တွက်' : '3. Wastage'}
                      </div>
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <div className="rounded-lg border border-rose-200/70 dark:border-rose-900/40 p-2.5 space-y-1.5">
                          <div className="text-[11px] font-semibold text-rose-500">
                            {language === 'MM' ? 'ပန်းထိမ်အလျော့တွက်' : 'Craft wastage'}
                          </div>
                          <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
                            <div className="w-[6.5rem]">
                              <label className="text-[10px] text-gray-500 block mb-0.5">Gram</label>
                              <NumberInput tabIndex={-1} min={0} step={0.001} value={formCraftDedGrams} onChange={(v) => applyPaeYwayFromGrams(v, setFormCraftDedGrams, setFormCraftDedPae, setFormCraftDedYway)} className="w-full px-2 py-1.5 text-xs font-bold rounded-lg border border-[#D4AF37]/50 bg-white dark:bg-[#1A1A1A]" />
                            </div>
                            <div className="hidden sm:block w-px self-stretch bg-gray-200 dark:bg-gray-700" />
                            <div className="w-[4rem]">
                              <label className="text-[10px] text-gray-500 block mb-0.5">ပဲ</label>
                              <NumberInput tabIndex={-1} min={0} value={formCraftDedPae} onChange={(v) => applyGramsFromPaeYway(v, formCraftDedYway, setFormCraftDedPae, setFormCraftDedYway, setFormCraftDedGrams)} className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]" />
                            </div>
                            <div className="w-[4rem]">
                              <label className="text-[10px] text-gray-500 block mb-0.5">ရွေး</label>
                              <NumberInput min={0} step={0.1} value={formCraftDedYway} onChange={(v) => applyGramsFromPaeYway(formCraftDedPae, v, setFormCraftDedPae, setFormCraftDedYway, setFormCraftDedGrams)} className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]" />
                            </div>
                          </div>
                        </div>
                        <div className="rounded-lg border border-rose-200/70 dark:border-rose-900/40 p-2.5 space-y-1.5">
                          <div className="text-[11px] font-semibold text-rose-500">
                            {language === 'MM' ? 'အမြတ်အလျော့တွက်' : 'Profit wastage'}
                          </div>
                          <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
                            <div className="w-[6.5rem]">
                              <label className="text-[10px] text-gray-500 block mb-0.5">Gram</label>
                              <NumberInput tabIndex={-1} min={0} step={0.001} value={formProfitDedGrams} onChange={(v) => applyPaeYwayFromGrams(v, setFormProfitDedGrams, setFormProfitDedPae, setFormProfitDedYway)} className="w-full px-2 py-1.5 text-xs font-bold rounded-lg border border-[#D4AF37]/50 bg-white dark:bg-[#1A1A1A]" />
                            </div>
                            <div className="hidden sm:block w-px self-stretch bg-gray-200 dark:bg-gray-700" />
                            <div className="w-[4rem]">
                              <label className="text-[10px] text-gray-500 block mb-0.5">ပဲ</label>
                              <NumberInput tabIndex={-1} min={0} value={formProfitDedPae} onChange={(v) => applyGramsFromPaeYway(v, formProfitDedYway, setFormProfitDedPae, setFormProfitDedYway, setFormProfitDedGrams)} className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]" />
                            </div>
                            <div className="w-[4rem]">
                              <label className="text-[10px] text-gray-500 block mb-0.5">ရွေး</label>
                              <NumberInput min={0} step={0.1} value={formProfitDedYway} onChange={(v) => applyGramsFromPaeYway(formProfitDedPae, v, setFormProfitDedPae, setFormProfitDedYway, setFormProfitDedGrams)} className="w-full px-1.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A]" />
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900 space-y-2">
                        <div className="flex items-center justify-between text-xs font-bold text-rose-700 dark:text-rose-300">
                          <span>{language === 'MM' ? 'စုစုပေါင်းအလျော့တွက်' : 'Total wastage'}</span>
                          <span className="text-rose-400/80 font-normal">Gram · ကျပ် / ပဲ / ရွေး</span>
                        </div>
                        <div className="flex flex-wrap items-end gap-y-2">
                          <div className="w-[7.5rem]">
                            <label className="text-[11px] text-rose-500/80 block mb-0.5">Gram</label>
                            <input
                              type="text"
                              readOnly
                              tabIndex={-1}
                              value={totalWasteGrams}
                              className="w-full px-2.5 py-1.5 text-xs font-extrabold rounded-lg border border-rose-300 dark:border-rose-800 bg-white/80 dark:bg-[#1A1A1A] text-rose-800 dark:text-rose-200 font-mono"
                            />
                          </div>
                          <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                          <div className="hidden sm:block w-px self-stretch bg-rose-300 dark:bg-rose-700 my-1" />
                          <div className="hidden sm:block w-8 shrink-0" aria-hidden />
                          <div className="flex flex-wrap gap-1.5">
                            <div className="w-[4.5rem]">
                              <label className="text-[11px] text-rose-500/80 block mb-0.5">ကျပ်</label>
                              <input
                                type="text"
                                readOnly
                                tabIndex={-1}
                                value={totalWasteKpy.kyat}
                                className="w-full px-1.5 py-1.5 text-xs font-extrabold rounded-lg border border-rose-300 dark:border-rose-800 bg-white/80 dark:bg-[#1A1A1A] text-rose-800 dark:text-rose-200 font-mono"
                              />
                            </div>
                            <div className="w-[4.5rem]">
                              <label className="text-[11px] text-rose-500/80 block mb-0.5">ပဲ</label>
                              <input
                                type="text"
                                readOnly
                                tabIndex={-1}
                                value={totalWasteKpy.pae}
                                className="w-full px-1.5 py-1.5 text-xs font-extrabold rounded-lg border border-rose-300 dark:border-rose-800 bg-white/80 dark:bg-[#1A1A1A] text-rose-800 dark:text-rose-200 font-mono"
                              />
                            </div>
                            <div className="w-[4.5rem]">
                              <label className="text-[11px] text-rose-500/80 block mb-0.5">ရွေး</label>
                              <input
                                type="text"
                                readOnly
                                tabIndex={-1}
                                value={totalWasteKpy.yway}
                                className="w-full px-1.5 py-1.5 text-xs font-extrabold rounded-lg border border-rose-300 dark:border-rose-800 bg-white/80 dark:bg-[#1A1A1A] text-rose-800 dark:text-rose-200 font-mono"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="border-t border-gray-200 dark:border-gray-700 pt-3 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <label className="text-[11px] font-semibold text-gray-600 block mb-0.5">
                            {language === 'MM' ? 'အရင်းလက်ခ' : 'Cost craft'}
                          </label>
                          <NumberInput step={1000} value={formCraftsmanship} onChange={setFormCraftsmanship} className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A] font-mono" />
                        </div>
                        <div>
                          <label className="text-[11px] font-semibold text-gray-600 block mb-0.5">
                            {language === 'MM' ? 'အမြတ်လက်ခ' : 'Profit craft'}
                          </label>
                          <NumberInput step={1000} value={formCraftProfit} onChange={setFormCraftProfit} className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A] font-mono" />
                        </div>
                        <div>
                          <label className="text-[11px] font-semibold text-gray-600 block mb-0.5">
                            {language === 'MM' ? 'စုစုပေါင်းလက်ခ' : 'Total craft'}
                          </label>
                          <input type="text" readOnly tabIndex={-1} value={formatMMK(mmCraftTotal)} className="w-full px-2.5 py-1.5 text-xs font-extrabold rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 font-mono" />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <label className="text-[11px] font-semibold text-gray-600 block mb-0.5">
                            {language === 'MM' ? 'ကျောက်ဖိုးအရင်း' : 'Stone cost'}
                          </label>
                          <NumberInput step={500} value={formStonePrice} onChange={setFormStonePrice} className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A] font-mono" />
                        </div>
                        <div>
                          <label className="text-[11px] font-semibold text-gray-600 block mb-0.5">
                            {language === 'MM' ? 'ကျောက်ဖိုးအမြတ်' : 'Stone profit'}
                          </label>
                          <NumberInput step={500} value={formStoneProfit} onChange={setFormStoneProfit} className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1A1A1A] font-mono" />
                        </div>
                        <div>
                          <label className="text-[11px] font-semibold text-gray-600 block mb-0.5">
                            {language === 'MM' ? 'ကျောက်ဖိုးစုစုပေါင်း' : 'Total stone'}
                          </label>
                          <input type="text" readOnly tabIndex={-1} value={formatMMK(mmStoneTotal)} className="w-full px-2.5 py-1.5 text-xs font-extrabold rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300 font-mono" />
                        </div>
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                        {language === 'MM'
                          ? '၄။ ရွှေချိန် (Net) = (အထည် − ကျောက်) + စုစုပေါင်းအလျော့တွက်'
                          : '4. Net = (Gross − Gem) + Total wastage'}
                      </span>
                      <span className="text-sm font-extrabold text-emerald-700 dark:text-emerald-400">
                        {language === 'MM' ? formatKPYMyanmar(computedNet) : formatKPYEnglish(computedNet)}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {/* Live Barcode Tag Preview (Exact 75mm × 15mm Print Layout) */}
              <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-[#141414] border border-gray-200 dark:border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center space-x-1.5 text-xs font-bold text-gray-800 dark:text-gray-200">
                    <Printer className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>
                      {language === 'MM'
                        ? 'ဘားကုဒ်တံဆိပ် နမူနာ (Barcode Tag Preview - 75mm × 15mm)'
                        : 'Barcode Tag Preview (75mm × 15mm)'}
                    </span>
                  </div>
                  <span className="text-[11px] text-gray-500 dark:text-gray-400">
                    {language === 'MM'
                      ? 'အချက်အလက်ဖြည့်သွင်းနေစဉ် တိုက်ရိုက်ကြည့်ရှုပြီး ချက်ချင်း Print ထုတ်ယူနိုင်ပါသည်'
                      : 'Live preview updates as you type — print directly anytime'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-center sm:justify-end gap-3 overflow-x-auto py-1">
                  <InventoryBarcodeTag
                    ref={formBarcodePrintRef}
                    item={formPreviewItem}
                    kyatToGrams={kyatToGrams}
                    bahtBuyRate={sellRate}
                    offsetY={1.5}
                    offsetX={0}
                    printerModel="xprinter"
                    headOrder="text_first"
                    rotate180={false}
                  />
                  <button
                    type="button"
                    onClick={() => handlePrintFormBarcodeTag()}
                    className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center space-x-1.5 shadow-sm transition shrink-0"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{language === 'MM' ? 'ကတ်ပြား ပရင့်ထုတ်' : 'Print Tag'}</span>
                  </button>
                </div>
              </div>

              {/* Total Summary Footer */}
              <div className="p-3 rounded-xl bg-[#FAF8F2] dark:bg-[#221F18] border border-[#D4AF37]/30 flex items-center justify-between">
                <div>
                  <span className="text-xs text-gray-500 dark:text-gray-400 block">
                    {isThaiEntry
                      ? language === 'MM'
                        ? 'ထိုင်းရွှေပေါက်ဈေးဖြင့် ခန့်မှန်းရောင်းဈေး (ဘတ်):'
                        : 'Estimated selling price (Baht):'
                      : language === 'MM'
                        ? 'ယနေ့ပေါက်ဈေးဖြင့် ခန့်မှန်းရောင်းဈေး:'
                        : 'Estimated Selling Price:'}
                  </span>
                  <span className="text-xs text-gray-400">
                    {isThaiEntry
                      ? `(ရွှေတန်ဖိုး ${fmtBaht(valuation.goldAmount)} + အရင်းလက်ခ ${fmtBaht(formCraftsmanship)} + အမြတ်လက်ခ ${fmtBaht(formCraftProfit)})`
                      : `(ရွှေတန်ဖိုး ${formatMMK(valuation.goldAmount)} + စုစုပေါင်းလက်ခ ${formatMMK(mmCraftTotal)} + ကျောက်ဖိုးစုစုပေါင်း ${formatMMK(mmStoneTotal)})`}
                  </span>
                </div>
                <div className="text-lg font-extrabold text-[#996515] dark:text-amber-300 font-mono">
                  {isThaiEntry
                    ? fmtBaht(thaiBahtBreakdown?.totalPrice || 0)
                    : formatMMK(estimatedTotalSelling)}
                </div>
              </div>
              </div>

              <div className="px-5 sm:px-6 py-3 border-t border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-white dark:bg-[#1A1A1A]">
                <button
                  type="button"
                  onClick={() => handlePrintFormBarcodeTag()}
                  className="px-4 py-2 rounded-xl border border-[#D4AF37] bg-[#FAF8F2] dark:bg-[#221F18] text-[#996515] dark:text-amber-300 text-xs font-bold hover:bg-[#D4AF37]/15 flex items-center space-x-1.5 transition"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{language === 'MM' ? 'ကတ်ပြား ပရင့်ထုတ်' : 'Print Tag'}</span>
                </button>
                <div className="flex items-center space-x-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-4 py-2 rounded-xl border border-gray-300 dark:border-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800"
                  >
                    {language === 'MM' ? 'ပယ်ဖျက်' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-[#D4AF37] text-white text-xs font-bold hover:bg-[#C5A059] transition shadow-md"
                  >
                    {language === 'MM' ? 'စာရင်းသွင်းမည်' : 'Save Item'}
                  </button>
                </div>
              </div>

            </form>

          </div>
        </ModalOverlay>
      )}

      {/* Quick Add Quantity (+Qty) Modal */}
      {addQtyItem && (
        <ModalOverlay onClose={() => !addingQty && setAddQtyItem(null)}>
          <div className="bg-white dark:bg-[#1A1A1A] rounded-2xl max-w-md w-full p-5 shadow-2xl border border-gray-200 dark:border-gray-800">
            <div className="flex items-center justify-between pb-3 border-b border-gray-200 dark:border-gray-800">
              <h3 className="font-bold text-gray-900 dark:text-white text-sm flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>
                  {language === 'MM'
                    ? 'ရှိပြီးသားပစ္စည်း အရေအတွက် (Qty) ထပ်တိုးရန်'
                    : 'Add Quantity to Existing Item'}
                </span>
              </h3>
              <button
                type="button"
                disabled={addingQty}
                onClick={() => setAddQtyItem(null)}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmAddQty} className="mt-4 space-y-4 text-xs">
              {/* Item Read-Only Summary */}
              <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-[#141414] border border-gray-200 dark:border-gray-800 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm text-gray-900 dark:text-white truncate">
                    {addQtyItem.name_mm || addQtyItem.name}
                  </span>
                  <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 shrink-0">
                    {addQtyItem.barcode}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-600 dark:text-gray-400">
                  <span>
                    {getGoldOriginForPurity(addQtyItem.purity, addQtyItem.item_type).label} ·{' '}
                    <strong className="text-gray-800 dark:text-gray-200">
                      {getPurityDisplay(addQtyItem.purity)}
                    </strong>
                  </span>
                  <span className="font-mono font-bold text-gray-800 dark:text-gray-200">
                    {isThaiGoldClass(addQtyItem.purity, addQtyItem.item_type) &&
                    addQtyItem.thai_weight_unit
                      ? `${Number(addQtyItem.thai_weight_unit).toFixed(2)} g`
                      : `${kpyToGrams(
                          {
                            kyat: addQtyItem.net_weight_kyat,
                            pae: addQtyItem.net_weight_pae,
                            yway: addQtyItem.net_weight_yway,
                          },
                          kyatToGrams
                        ).toFixed(3)} g (${formatKPYMyanmar({
                          kyat: addQtyItem.net_weight_kyat,
                          pae: addQtyItem.net_weight_pae,
                          yway: addQtyItem.net_weight_yway,
                        })})`}
                  </span>
                </div>
                <div className="pt-1.5 border-t border-gray-200/70 dark:border-gray-800 flex items-center justify-between text-[11px]">
                  <span className="text-gray-500">
                    {language === 'MM' ? 'လက်ရှိ ဆိုင်ရှိအရေအတွက်:' : 'Current In-Stock Qty:'}
                  </span>
                  <span className="font-mono font-extrabold text-amber-700 dark:text-amber-400">
                    {addQtyItem.listQty} {language === 'MM' ? 'ခု' : 'pcs'}
                  </span>
                </div>
              </div>

              {/* Quantity Input & Quick Buttons */}
              <div className="space-y-2">
                <label className="block font-bold text-gray-700 dark:text-gray-300">
                  {language === 'MM' ? 'ထပ်တိုးမည့် အရေအတွက် (Add Qty) *' : 'Quantity to Add *'}
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAddQtyCount((c) => Math.max(1, (Number(c) || 1) - 1))}
                    className="w-10 h-10 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#121212] hover:bg-gray-100 dark:hover:bg-gray-800 font-bold text-base text-gray-700 dark:text-gray-200 cursor-pointer"
                  >
                    −
                  </button>
                  <NumberInput
                    min={1}
                    max={500}
                    step={1}
                    value={addQtyCount}
                    onChange={(v) =>
                      setAddQtyCount(Math.max(1, Math.min(500, Math.floor(Number(v) || 1))))
                    }
                    className="flex-1 h-10 px-3 text-center font-mono text-sm font-extrabold rounded-xl border border-emerald-400 dark:border-emerald-700 bg-white dark:bg-[#121212] text-gray-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setAddQtyCount((c) => Math.min(500, (Number(c) || 1) + 1))}
                    className="w-10 h-10 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#121212] hover:bg-gray-100 dark:hover:bg-gray-800 font-bold text-base text-gray-700 dark:text-gray-200 cursor-pointer"
                  >
                    +
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {[1, 2, 3, 5, 10, 20].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAddQtyCount(preset)}
                      className={`px-2.5 py-1 rounded-lg font-mono text-[11px] font-bold border transition cursor-pointer ${
                        addQtyCount === preset
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-gray-50 dark:bg-[#121212] border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-emerald-400'
                      }`}
                    >
                      +{preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Resulting Total Preview */}
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 space-y-1">
                <div className="flex items-center justify-between font-bold text-emerald-900 dark:text-emerald-200">
                  <span>
                    {language === 'MM'
                      ? 'ထပ်တိုးပြီး စုစုပေါင်း ဆိုင်ရှိအရေအတွက်:'
                      : 'New Total In-Stock Qty:'}
                  </span>
                  <span className="font-mono text-sm font-extrabold text-emerald-700 dark:text-emerald-300">
                    {addQtyItem.listQty} + {addQtyCount} = {addQtyItem.listQty + addQtyCount}{' '}
                    {language === 'MM' ? 'ခု' : 'pcs'}
                  </span>
                </div>
                <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                  {language === 'MM'
                    ? '✓ ထပ်တိုးလိုက်သော အရေအတွက်သည် ယနေ့အဝင်စာရင်း (အထည်စတော့စာရင်းချုပ် နှင့် နေ့စဉ်လက်ကျန်စာရင်း) များတွင် အလိုအလျောက် အကျုံးဝင်ပါမည်။'
                    : '✓ Added units are recorded as today’s stock inflow in Stock Summary & Daily Stock Ledger.'}
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-200 dark:border-gray-800">
                <button
                  type="button"
                  disabled={addingQty}
                  onClick={() => setAddQtyItem(null)}
                  className="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 font-bold text-xs transition cursor-pointer"
                >
                  {language === 'MM' ? 'မလုပ်ပါ' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={addingQty}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    {addingQty
                      ? language === 'MM'
                        ? 'ထပ်တိုးနေသည်...'
                        : 'Adding...'
                      : language === 'MM'
                        ? `+${addQtyCount} ခု ထပ်တိုးသိမ်းမည်`
                        : `Add +${addQtyCount} Qty`}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </ModalOverlay>
      )}

      {/* Barcode Tag Print Preview Modal */}
      {tagItem && (
        <ModalOverlay>
          <div className="bg-white dark:bg-[#1A1A1A] rounded-2xl max-w-lg w-full p-5 shadow-2xl border border-[#D4AF37]/30">
            <div className="flex items-center justify-between pb-3 border-b border-gray-200 dark:border-gray-800">
              <h3 className="font-bold text-gray-900 dark:text-white text-sm flex items-center space-x-2">
                <Printer className="w-4 h-4 text-[#D4AF37]" />
                <span>
                  {language === 'MM' ? 'ရတနာ ဘားကုဒ်တံဆိပ် ထုတ်မည်' : 'Print Jewelry Barcode Tag'}
                </span>
              </h3>
              <button
                onClick={() => setTagItem(null)}
                className="p-1 rounded text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-3">
              <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-800/60 leading-relaxed">
                {language === 'MM'
                  ? '💡 Xprinter XP-410B (75mm × 15mm) စက္ကူဆိုဒ်၊ Margins: None သတ်မှတ်ပြီး ထုတ်ယူနိုင်ပါသည်။'
                  : '💡 Xprinter XP-410B (75mm × 15mm) stock, Margins: None.'}
              </p>

              {/* Preview (screen) */}
              <div className="w-full flex flex-col items-center justify-center py-4 bg-gray-50 dark:bg-black/30 rounded-xl border border-gray-200 dark:border-gray-800 overflow-x-auto">
                <span className="text-[10px] text-gray-400 mb-2 font-mono">
                  Dumbbell Tag 75mm × 15mm Preview
                </span>
                <InventoryBarcodeTag
                  ref={barcodePrintRef}
                  item={tagItem}
                  kyatToGrams={kyatToGrams}
                  bahtBuyRate={resolveBahtMmkRate(shopSettings)}
                  offsetY={1.5}
                  offsetX={0}
                  printerModel="xprinter"
                  headOrder="text_first"
                  rotate180={false}
                />
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-gray-100 dark:border-gray-800">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={tagExporting}
                  onClick={() => tagItem && handleDownloadTagImage(tagItem)}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center space-x-1.5 shadow-xs transition-colors disabled:opacity-50"
                  title="AIMO Mobile App ထဲ သွင်းထုတ်ရန် ဓာတ်ပုံအဖြစ် သိမ်းဆည်းခြင်း"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{tagExporting ? 'ထုတ်ယူနေပါသည်…' : (language === 'MM' ? 'ပုံအဖြစ် ဒေါင်းလုဒ် (PNG)' : 'Save as Image (PNG)')}</span>
                </button>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => setTagItem(null)}
                  className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => handlePrintBarcodeTag()}
                  className="px-4 py-1.5 rounded-lg bg-[#D4AF37] text-white text-xs font-bold hover:bg-[#C5A059] flex items-center space-x-1 shadow-xs"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{language === 'MM' ? 'ကတ်ပြား ပရင့်ထုတ်' : 'Print Tag'}</span>
                </button>
              </div>
            </div>
          </div>
        </ModalOverlay>
      )}

    </div>
  );
};
