import type { RowDataPacket, ResultSetHeader, PoolConnection } from 'mysql2/promise';
import { getPool } from '../config/db.js';
import { HttpError } from '../middlewares/errorHandler.js';
import { num, optionalStrId, parseId, parseOptionalId, strId, toIso } from '../utils/helpers.js';
import {
  derivePriceFromMeelin,
  derivedPricesFromMeelin,
  calculateNetWeight,
  calculateNetFromParts,
  calculateGoldValuation,
  calculateThaiGoldPrice,
  calculateSaleLineBreakdown,
  estimateSellingPrice,
  generateBarcode,
  generateInvoiceNo,
  kpyToYway,
  ywayToKpy,
  kpyToGrams,
  gramsToKpy,
  KYAT_TO_GRAMS,
  isThaiPurityCode,
  type WeightKPY,
} from '../utils/goldCalculations.js';

function mapStaff(row: RowDataPacket) {
  return {
    id: strId(row.id),
    username: row.username,
    name: row.name,
    nameMM: row.name_mm,
    role: row.role as 'OWNER' | 'MANAGER' | 'CASHIER',
    phone: row.phone ?? undefined,
    avatarColor: row.avatar_color,
    is_active: row.is_active == null ? true : Boolean(Number(row.is_active)),
  };
}

function mapMasterCategory(row: RowDataPacket) {
  return {
    id: strId(row.id),
    code: row.code,
    name_mm: row.name_mm,
    name_en: row.name_en,
    category_group: (row.category_group as 'PRODUCT' | 'GOLD_CLASS' | 'GOLD_ORIGIN' | 'OTHER') || 'PRODUCT',
    gold_origin: row.gold_origin ? String(row.gold_origin) : undefined,
    description: row.description ? String(row.description) : '',
    sort_order: Number(row.sort_order || 0),
    is_active: Boolean(Number(row.is_active)),
    usage_count: row.usage_count != null ? Number(row.usage_count) : undefined,
    created_at: toIso(row.created_at),
    updated_at: row.updated_at ? toIso(row.updated_at) : undefined,
  };
}

const CATEGORY_GROUPS = new Set(['PRODUCT', 'GOLD_CLASS', 'GOLD_ORIGIN', 'OTHER']);

/** Add calendar months to an ISO yyyy-mm-dd date (local components, no UTC shift). */
function addMonthsISO(isoDate: string, months: number): string {
  const parts = String(isoDate || '').slice(0, 10).split('-').map(Number);
  const y = parts[0] || 1970;
  const m = parts[1] || 1;
  const d = parts[2] || 1;
  const dt = new Date(y, m - 1, d);
  dt.setMonth(dt.getMonth() + months);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function normalizeCategoryCode(raw: unknown) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
}

function normalizeCategoryGroup(raw: unknown): 'PRODUCT' | 'GOLD_CLASS' | 'GOLD_ORIGIN' | 'OTHER' {
  const g = String(raw || 'PRODUCT').toUpperCase();
  return CATEGORY_GROUPS.has(g) ? (g as 'PRODUCT' | 'GOLD_CLASS' | 'GOLD_ORIGIN' | 'OTHER') : 'PRODUCT';
}

function mapPermissionModule(row: RowDataPacket) {
  return {
    id: strId(row.id),
    module_key: row.module_key,
    name_mm: row.name_mm,
    name_en: row.name_en,
    sort_order: Number(row.sort_order || 0),
  };
}

function mapRolePermission(row: RowDataPacket) {
  return {
    id: strId(row.id),
    role: row.role as 'OWNER' | 'MANAGER' | 'CASHIER',
    module_key: row.module_key,
    can_create: Boolean(Number(row.can_create)),
    can_read: Boolean(Number(row.can_read)),
    can_update: Boolean(Number(row.can_update)),
    can_delete: Boolean(Number(row.can_delete)),
    name_mm: row.name_mm ?? undefined,
    name_en: row.name_en ?? undefined,
  };
}

function mapPrice(row: RowDataPacket) {
  return {
    id: strId(row.id),
    gold_type: row.gold_type,
    name_mm: row.name_mm,
    name_en: row.name_en,
    price_per_kyat: num(row.price_per_kyat),
    buy_price_per_kyat: num(row.buy_price_per_kyat),
    updated_at: toIso(row.updated_at),
  };
}

function mapCustomer(row: RowDataPacket) {
  return {
    id: strId(row.id),
    name: row.name,
    phone: row.phone,
    nrc: row.nrc != null ? String(row.nrc) : '',
    address: row.address ?? '',
    created_at: toIso(row.created_at),
    outstanding_balance: num(row.outstanding_balance),
  };
}

function mapInventory(row: RowDataPacket) {
  return {
    id: strId(row.id),
    barcode: row.barcode,
    category: row.category,
    name: row.name,
    name_mm: row.name_mm,
    weight_kyat: num(row.weight_kyat),
    weight_pae: num(row.weight_pae),
    weight_yway: num(row.weight_yway),
    gemstone_weight_kyat: num(row.gemstone_weight_kyat),
    gemstone_weight_pae: num(row.gemstone_weight_pae),
    gemstone_weight_yway: num(row.gemstone_weight_yway),
    craft_deduction_pae: num(row.craft_deduction_pae),
    craft_deduction_yway: num(row.craft_deduction_yway),
    profit_deduction_pae: num(row.profit_deduction_pae),
    profit_deduction_yway: num(row.profit_deduction_yway),
    deduction_pae: num(row.deduction_pae),
    deduction_yway: num(row.deduction_yway),
    net_weight_kyat: num(row.net_weight_kyat),
    net_weight_pae: num(row.net_weight_pae),
    net_weight_yway: num(row.net_weight_yway),
    purity: row.purity,
    item_type: row.item_type,
    craftsmanship_fee: num(row.craftsmanship_fee),
    craftsmanship_profit_fee: num(row.craftsmanship_profit_fee),
    stone_price: num(row.stone_price),
    stone_profit_price: num(row.stone_profit_price),
    selling_price_estimated: num(row.selling_price_estimated),
    craftsmanship_fee_baht: num(row.craftsmanship_fee_baht),
    craftsmanship_profit_fee_baht: num(row.craftsmanship_profit_fee_baht),
    selling_price_baht: num(row.selling_price_baht),
    baht_mmk_rate: row.baht_mmk_rate != null ? num(row.baht_mmk_rate) : undefined,
    thai_gold_baht_snapshot:
      row.thai_gold_baht_snapshot != null ? num(row.thai_gold_baht_snapshot) : undefined,
    status: row.status,
    thai_weight_unit: row.thai_weight_unit != null ? num(row.thai_weight_unit) : undefined,
    created_at: toIso(row.created_at),
    image_url: row.image_url ?? undefined,
  };
}

function mapTxnItem(row: RowDataPacket) {
  return {
    id: strId(row.id),
    transaction_id: strId(row.transaction_id),
    item_id: optionalStrId(row.item_id),
    item_name: row.item_name,
    barcode: row.item_barcode != null ? String(row.item_barcode) : undefined,
    category: row.category,
    weight: {
      kyat: num(row.weight_kyat),
      pae: num(row.weight_pae),
      yway: num(row.weight_yway),
    },
    gemstone_weight: {
      kyat: num(row.gemstone_weight_kyat),
      pae: num(row.gemstone_weight_pae),
      yway: num(row.gemstone_weight_yway),
    },
    net_weight: {
      kyat: num(row.net_weight_kyat),
      pae: num(row.net_weight_pae),
      yway: num(row.net_weight_yway),
    },
    purity: row.purity,
    gold_price_snapshot: num(row.gold_price_snapshot),
    gold_amount: num(row.gold_amount),
    craftsmanship_fee: num(row.craftsmanship_fee),
    stone_price: num(row.stone_price),
    wastage_amount: num(row.wastage_amount),
    subtotal: num(row.subtotal),
    item_type: row.item_type,
    thai_weight_unit: row.thai_weight_unit != null ? num(row.thai_weight_unit) : undefined,
    line_role: row.line_role != null ? String(row.line_role) : undefined,
  };
}

function mapTxn(row: RowDataPacket, items: ReturnType<typeof mapTxnItem>[] = []) {
  return {
    id: strId(row.id),
    invoice_no: row.invoice_no,
    customer_id: strId(row.customer_id ?? ''),
    customer_name: row.customer_name,
    customer_phone: row.customer_phone ?? '',
    transaction_type: row.transaction_type,
    items,
    gold_price_snapshot: num(row.gold_price_snapshot),
    craftsmanship_total: num(row.craftsmanship_total),
    stone_total: num(row.stone_total),
    discount_amount: num(row.discount_amount),
    tax_amount: num(row.tax_amount),
    total_amount: num(row.total_amount),
    paid_amount: num(row.paid_amount),
    remaining_amount: num(row.remaining_amount),
    interest_rate: num(row.interest_rate),
    credit_due_date: row.credit_due_date ? String(row.credit_due_date).slice(0, 10) : undefined,
    is_installment: Boolean(Number(row.is_installment || 0)),
    payment_method: row.payment_method,
    notes: row.notes ?? undefined,
    created_at: toIso(row.created_at),
  };
}

function mapOrder(row: RowDataPacket) {
  return {
    id: strId(row.id),
    order_no: row.order_no,
    customer_id: strId(row.customer_id ?? ''),
    customer_name: row.customer_name,
    customer_phone: row.customer_phone,
    item_type: row.item_type,
    description: row.description,
    purity: row.purity,
    target_weight: {
      kyat: num(row.target_weight_kyat),
      pae: num(row.target_weight_pae),
      yway: num(row.target_weight_yway),
    },
    craftsmanship_fee: num(row.craftsmanship_fee),
    deposit_amount: num(row.deposit_amount),
    estimated_total_price: num(row.estimated_total_price),
    remaining_balance: num(row.remaining_balance),
    order_date: String(row.order_date).slice(0, 10),
    due_date: String(row.due_date).slice(0, 10),
    status: row.status,
    gold_rate_snapshot: num(row.gold_rate_snapshot),
    created_at: toIso(row.created_at),
  };
}

function mapGoldsmithJob(row: RowDataPacket) {
  return {
    id: strId(row.id),
    job_no: row.job_no,
    source_type: row.source_type as 'INVENTORY' | 'ORDER' | 'OLD_GOLD',
    status: row.status as 'SENT' | 'RETURNED' | 'HANDED_OVER',
    inventory_item_id: optionalStrId(row.inventory_item_id),
    order_id: optionalStrId(row.order_id),
    sale_transaction_id: optionalStrId(row.sale_transaction_id),
    returned_inventory_id: optionalStrId(row.returned_inventory_id),
    item_name: row.item_name,
    category: row.category ?? '',
    purity: row.purity,
    item_type: row.item_type ?? 'MYANMAR_GOLD',
    weight: {
      kyat: num(row.weight_kyat),
      pae: num(row.weight_pae),
      yway: num(row.weight_yway),
    },
    thai_weight_unit: row.thai_weight_unit != null ? num(row.thai_weight_unit) : undefined,
    source_grams: num(row.source_grams),
    source_purity: row.source_purity ? String(row.source_purity) : undefined,
    source_category: row.source_category ? String(row.source_category) : undefined,
    craft_fee: num(row.craft_fee),
    fee_paid: Boolean(Number(row.fee_paid)),
    fee_paid_at: row.fee_paid_at ? toIso(row.fee_paid_at) : undefined,
    return_due_date: row.return_due_date
      ? String(row.return_due_date).slice(0, 10)
      : undefined,
    notes: row.notes ? String(row.notes) : undefined,
    sent_at: toIso(row.sent_at || row.created_at),
    returned_at: row.returned_at ? toIso(row.returned_at) : undefined,
    handed_over_at: row.handed_over_at ? toIso(row.handed_over_at) : undefined,
    created_at: toIso(row.created_at),
    order_no: row.order_no ? String(row.order_no) : undefined,
    customer_name: row.customer_name ? String(row.customer_name) : undefined,
    inventory_barcode: row.inventory_barcode ? String(row.inventory_barcode) : undefined,
  };
}

function mapPawn(row: RowDataPacket) {
  const start = String(row.start_date).slice(0, 10);
  const due = String(row.due_date).slice(0, 10);
  const rate = num(row.monthly_interest_rate);
  const principal = num(row.loan_amount);
  const storedAccrued = num(row.accrued_interest);
  const storedStatus = String(row.status || 'ACTIVE');
  // Overdue = contract due_date already passed (not last-interest date).
  // Never keep a stale OVERDUE when due is still in the future.
  const todayLocal = (() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  })();
  const status =
    storedStatus === 'REDEEMED' || storedStatus === 'CONFISCATED'
      ? storedStatus
      : due < todayLocal
        ? 'OVERDUE'
        : 'ACTIVE';
  // Accrue by full months elapsed since start (min 1 month while active)
  let months = 1;
  try {
    const s = new Date(start);
    const now = new Date();
    months = Math.max(
      1,
      (now.getFullYear() - s.getFullYear()) * 12 + (now.getMonth() - s.getMonth())
    );
  } catch {
    months = 1;
  }
  const liveAccrued =
    status === 'REDEEMED' || status === 'CONFISCATED'
      ? storedAccrued
      : Math.round((principal * rate * months) / 100);

  return {
    id: strId(row.id),
    pawn_ticket_no: row.pawn_ticket_no,
    vno: row.vno ?? undefined,
    customer_id: strId(row.customer_id ?? ''),
    customer_name: row.customer_name,
    customer_phone: row.customer_phone,
    item_name: row.item_name,
    item_type: row.item_type ?? undefined,
    gold_kind: row.gold_kind ?? undefined,
    weight: {
      kyat: num(row.weight_kyat),
      pae: num(row.weight_pae),
      yway: num(row.weight_yway),
    },
    weight_grams: num(row.weight_grams),
    purity: row.purity,
    evaluated_value: num(row.evaluated_value),
    loan_amount: principal,
    loan_amount_baht: num(row.loan_amount_baht),
    monthly_interest_rate: rate,
    loss_months: num(row.loss_months, 3),
    start_date: start,
    due_date: due,
    last_interest_date: row.last_interest_date
      ? String(row.last_interest_date).slice(0, 10)
      : undefined,
    next_interest_date: row.next_interest_date
      ? String(row.next_interest_date).slice(0, 10)
      : undefined,
    status,
    accrued_interest: liveAccrued,
    interest_paid_kyat: num(row.interest_paid_kyat),
    interest_paid_baht: num(row.interest_paid_baht),
    redeem_date: row.redeem_date ? String(row.redeem_date).slice(0, 10) : undefined,
    redeem_months: row.redeem_months != null ? num(row.redeem_months) : undefined,
    redeem_days:
      row.redeem_days != null
        ? num(row.redeem_days)
        : row.redeem_months != null
          ? Math.max(1, num(row.redeem_months) * 30)
          : undefined,
    redeem_interest_kyat: row.redeem_interest_kyat != null ? num(row.redeem_interest_kyat) : undefined,
    redeem_interest_baht: row.redeem_interest_baht != null ? num(row.redeem_interest_baht) : undefined,
    discount_kyat: row.discount_kyat != null ? num(row.discount_kyat) : undefined,
    discount_baht: row.discount_baht != null ? num(row.discount_baht) : undefined,
    redeem_total_kyat: row.redeem_total_kyat != null ? num(row.redeem_total_kyat) : undefined,
    redeem_total_baht: row.redeem_total_baht != null ? num(row.redeem_total_baht) : undefined,
    notes: row.notes ?? undefined,
    customer_signature: row.customer_signature ?? undefined,
    owner_signature: row.owner_signature ?? undefined,
  };
}

function mapPawnInterest(row: RowDataPacket) {
  // Prefer per-payment covered_until_date (snapshot); do not use pawn's current last_interest_date
  const covered =
    row.covered_until_date != null
      ? String(row.covered_until_date).slice(0, 10)
      : row.payment_last_interest_date != null
        ? String(row.payment_last_interest_date).slice(0, 10)
        : undefined;
  return {
    id: strId(row.id),
    pawn_id: strId(row.pawn_id),
    voucher_no: row.voucher_no,
    payment_date: String(row.payment_date).slice(0, 10),
    months_paid: num(row.months_paid, 1),
    days_paid: row.days_paid != null ? num(row.days_paid, 30) : Math.max(1, num(row.months_paid, 1) * 30),
    interest_kyat: num(row.interest_kyat),
    interest_baht: num(row.interest_baht),
    interest_rate: num(row.interest_rate),
    notes: row.notes ?? undefined,
    customer_name: row.customer_name ?? undefined,
    customer_phone: row.customer_phone ?? undefined,
    item_name: row.item_name ?? undefined,
    item_type: row.item_type ?? undefined,
    gold_kind: row.gold_kind ?? undefined,
    purity: row.purity ?? undefined,
    weight: row.weight_kyat != null
      ? {
          kyat: num(row.weight_kyat),
          pae: num(row.weight_pae),
          yway: num(row.weight_yway),
        }
      : undefined,
    weight_grams: row.weight_grams != null ? num(row.weight_grams) : undefined,
    loan_amount: row.loan_amount != null ? num(row.loan_amount) : undefined,
    loan_amount_baht: row.loan_amount_baht != null ? num(row.loan_amount_baht) : undefined,
    vno: row.vno != null ? String(row.vno) : undefined,
    pawn_ticket_no: row.pawn_ticket_no != null ? String(row.pawn_ticket_no) : undefined,
    due_date: row.due_date ? String(row.due_date).slice(0, 10) : undefined,
    last_interest_date: covered,
    covered_until_date: covered,
    next_interest_date: row.next_interest_date
      ? String(row.next_interest_date).slice(0, 10)
      : undefined,
    created_at: toIso(row.created_at),
  };
}

function mapLedger(row: RowDataPacket) {
  return {
    id: strId(row.id),
    type: row.type,
    category: row.category,
    amount: num(row.amount),
    description: row.description,
    reference_no: row.reference_no ?? undefined,
    date: String(row.date).slice(0, 10),
    entry_source: row.entry_source != null ? String(row.entry_source) : 'SYSTEM',
  };
}

function mapCreditDebtPayment(row: RowDataPacket) {
  return {
    id: strId(row.id),
    credit_debt_id: strId(row.credit_debt_id),
    payment_date: String(row.payment_date || '').slice(0, 10),
    amount: num(row.amount),
    gold_k: num(row.gold_k),
    gold_p: num(row.gold_p),
    gold_y: num(row.gold_y),
    payment_method: String(row.payment_method || 'CASH'),
    notes: row.notes != null ? String(row.notes) : '',
    created_at: toIso(row.created_at),
  };
}

function mapCreditDebt(row: RowDataPacket, payments?: ReturnType<typeof mapCreditDebtPayment>[]) {
  return {
    id: strId(row.id),
    debt_no: String(row.debt_no || ''),
    type: row.type as 'PAYABLE' | 'RECEIVABLE',
    asset_type: row.asset_type as 'MONEY' | 'GOLD',
    person_name: String(row.person_name || ''),
    phone: row.phone != null ? String(row.phone) : '',
    customer_id: optionalStrId(row.customer_id),
    address: row.address != null ? String(row.address) : '',
    total_amount: num(row.total_amount),
    paid_amount: num(row.paid_amount),
    remaining_amount: num(row.remaining_amount),
    total_gold_k: num(row.total_gold_k),
    total_gold_p: num(row.total_gold_p),
    total_gold_y: num(row.total_gold_y),
    paid_gold_k: num(row.paid_gold_k),
    paid_gold_p: num(row.paid_gold_p),
    paid_gold_y: num(row.paid_gold_y),
    remaining_gold_k: num(row.remaining_gold_k),
    remaining_gold_p: num(row.remaining_gold_p),
    remaining_gold_y: num(row.remaining_gold_y),
    gold_quality: row.gold_quality != null ? String(row.gold_quality) : '',
    date: String(row.date || '').slice(0, 10),
    due_date: row.due_date ? String(row.due_date).slice(0, 10) : undefined,
    status: row.status as 'PENDING' | 'PARTIAL' | 'SETTLED' | 'CANCELLED',
    notes: row.notes != null ? String(row.notes) : '',
    created_at: toIso(row.created_at),
    payments: payments || [],
  };
}

async function insertLedger(
  conn: Awaited<ReturnType<ReturnType<typeof getPool>['getConnection']>>,
  entry: {
    type: 'INCOME' | 'EXPENSE';
    category: string;
    amount: number;
    description: string;
    reference_no?: string;
    date: string;
  }
) {
  await conn.query(
    `INSERT INTO financial_ledger (type, category, amount, description, reference_no, date, entry_source)
     VALUES (:type, :category, :amount, :description, :reference_no, :date, 'SYSTEM')`,
    {
      type: entry.type,
      category: entry.category,
      amount: entry.amount,
      description: entry.description,
      reference_no: entry.reference_no ?? null,
      date: entry.date,
    }
  );
}

export const shopService = {
  async login(username: string, pin: string) {
    const pool = getPool();
    const trimmed = username.trim().toLowerCase();
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM staff_users WHERE is_active = 1 AND (LOWER(username) = :u OR LOWER(name) LIKE :like) LIMIT 1`,
      { u: trimmed, like: `%${trimmed}%` }
    );

    const user = rows[0];
    if (!user) {
      throw new HttpError(401, 'User not found. Use admin, manager, or cashier');
    }

    // Plain-text password comparison (no hashing)
    if (String(user.password) !== String(pin)) {
      throw new HttpError(401, 'Incorrect PIN code (Default: 1234)');
    }

    const staff = mapStaff(user);
    const permissions = await this.listPermissionsByRole(staff.role);
    return { ...staff, permissions };
  },

  async listStaff(includeInactive = false) {
    const [rows] = await getPool().query<RowDataPacket[]>(
      includeInactive
        ? `SELECT * FROM staff_users ORDER BY id ASC`
        : `SELECT * FROM staff_users WHERE is_active = 1 ORDER BY id ASC`
    );
    return rows.map(mapStaff);
  },

  async createStaff(data: Record<string, unknown>) {
    const username = String(data.username || '').trim().toLowerCase();
    const password = String(data.password || data.pin || '1234');
    if (!username || !data.name) throw new HttpError(400, 'username and name required');

    const [result] = await getPool().query<ResultSetHeader>(
      `INSERT INTO staff_users (username, name, name_mm, role, phone, password, avatar_color, is_active)
       VALUES (:username, :name, :name_mm, :role, :phone, :password, :avatar_color, :is_active)`,
      {
        username,
        name: data.name,
        name_mm: data.name_mm || data.nameMM || data.name,
        role: data.role || 'CASHIER',
        phone: data.phone ?? null,
        password,
        avatar_color: data.avatar_color || data.avatarColor || 'from-amber-600 to-yellow-600',
        is_active: data.is_active === false || data.is_active === 0 ? 0 : 1,
      } as any
    );
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM staff_users WHERE id = :id`,
      { id: result.insertId }
    );
    return mapStaff(rows[0]);
  },

  async updateStaff(id: string, data: Record<string, unknown>) {
    const staffId = parseId(id);
    const allowed = ['name', 'name_mm', 'role', 'phone', 'password', 'avatar_color', 'is_active'] as const;
    const sets: string[] = [];
    const params: Record<string, unknown> = { id: staffId };

    if (data.nameMM !== undefined) data.name_mm = data.nameMM;
    if (data.avatarColor !== undefined) data.avatar_color = data.avatarColor;
    if (data.pin !== undefined && data.password === undefined) data.password = data.pin;

    for (const key of allowed) {
      if (data[key] !== undefined) {
        sets.push(`\`${key}\` = :${key}`);
        params[key] = data[key];
      }
    }
    if (data.username !== undefined) {
      sets.push('username = :username');
      params.username = String(data.username).trim().toLowerCase();
    }
    if (!sets.length) throw new HttpError(400, 'No fields to update');

    await getPool().query(`UPDATE staff_users SET ${sets.join(', ')} WHERE id = :id`, params as any);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM staff_users WHERE id = :id`,
      { id: staffId }
    );
    if (!rows[0]) throw new HttpError(404, 'Staff not found');
    return mapStaff(rows[0]);
  },

  async deleteStaff(id: string) {
    const staffId = parseId(id);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM staff_users WHERE id = :id`,
      { id: staffId }
    );
    if (!rows[0]) throw new HttpError(404, 'Staff not found');
    if (String(rows[0].role) === 'OWNER') {
      const [owners] = await getPool().query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM staff_users WHERE role = 'OWNER' AND is_active = 1`
      );
      if (Number(owners[0]?.c || 0) <= 1) {
        throw new HttpError(400, 'Cannot delete the last owner account');
      }
    }
    await getPool().query(`DELETE FROM staff_users WHERE id = :id`, { id: staffId });
  },

  async getShopSettings() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT setting_key, setting_value FROM shop_settings`
    );
    const map = new Map(rows.map((r) => [String(r.setting_key), String(r.setting_value)]));
    const pos = (key: string, fallback = 0) => {
      const raw = Number(map.get(key));
      return Number.isFinite(raw) && raw > 0 ? raw : fallback;
    };
    // Prefer baht_mmk_rate (MMK per 1฿). Migrate legacy scaled buy/sell if needed.
    let bahtMmkRate = pos('baht_mmk_rate');
    if (!bahtMmkRate) {
      const sell = pos('baht_to_mmk_sell');
      const buy = pos('baht_to_mmk_buy');
      if (sell > 0) bahtMmkRate = Number((100000 / sell).toFixed(4));
      else if (buy > 0) bahtMmkRate = Number((100000 / buy).toFixed(4));
      else bahtMmkRate = Number((100000 / 765).toFixed(4));
    }
    return {
      kyat_to_grams: pos('kyat_to_grams', 16.6),
      baht_mmk_rate: bahtMmkRate,
      thai_gold_baht: pos('thai_gold_baht', 65000),
    };
  },

  async updateShopSettings(data: Record<string, unknown>) {
    const upsert = async (key: string, value: unknown) => {
      if (value == null) return;
      const v = Number(value);
      if (!Number.isFinite(v) || v <= 0) {
        throw new HttpError(400, `${key} must be a positive number`);
      }
      await getPool().query(
        `INSERT INTO shop_settings (setting_key, setting_value)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
        [key, String(v)]
      );
    };
    await upsert('kyat_to_grams', data.kyat_to_grams);
    // Single FX: MMK per 1 Baht (also accept legacy keys → convert)
    if (data.baht_mmk_rate != null) {
      await upsert('baht_mmk_rate', data.baht_mmk_rate);
    } else if (data.baht_to_mmk_sell != null) {
      const sell = Number(data.baht_to_mmk_sell);
      if (Number.isFinite(sell) && sell > 0) {
        await upsert('baht_mmk_rate', Number((100000 / sell).toFixed(4)));
      }
    } else if (data.baht_to_mmk_buy != null) {
      const buy = Number(data.baht_to_mmk_buy);
      if (Number.isFinite(buy) && buy > 0) {
        await upsert('baht_mmk_rate', Number((100000 / buy).toFixed(4)));
      }
    }
    await upsert('thai_gold_baht', data.thai_gold_baht);
    await this.revalueInStockInventory();
    return this.getShopSettings();
  },

  async getBootstrap() {
    const [
      prices,
      inventory,
      customers,
      transactions,
      orders,
      pawns,
      interestPayments,
      ledger,
      staff,
      categories,
      modules,
      rolePermissions,
      settings,
      goldsmithJobs,
      oldGoldInflows,
      merchantReturns,
      shopTransfers,
      melts,
      otherOutflows,
      creditDebts,
    ] = await Promise.all([
      this.listPrices(),
      this.listInventory(),
      this.listCustomers(),
      this.listTransactions(),
      this.listOrders(),
      this.listPawns(),
      this.listPawnInterestPayments(),
      this.listLedger(),
      this.listStaff(true),
      this.listMasterCategories(false),
      this.listPermissionModules(),
      this.listAllRolePermissions(),
      this.getShopSettings(),
      this.listGoldsmithJobs(),
      this.listOldGoldInflows(),
      this.listMerchantReturns(),
      this.listShopTransfers(),
      this.listMelts(),
      this.listOtherOutflows(),
      this.listCreditDebts(),
    ]);

    return {
      prices,
      inventory,
      customers,
      transactions,
      orders,
      pawns,
      interestPayments,
      ledger,
      staff,
      categories,
      modules,
      rolePermissions,
      settings,
      goldsmithJobs,
      oldGoldInflows,
      merchantReturns,
      shopTransfers,
      melts,
      otherOutflows,
      creditDebts,
    };
  },

  async listMasterCategories(activeOnly = true) {
    const [rows] = await getPool().query<RowDataPacket[]>(
      activeOnly
        ? `SELECT c.*,
             (SELECT COUNT(*) FROM inventory_items i
               WHERE i.category = c.code OR i.purity = c.code
                 OR (c.category_group = 'GOLD_ORIGIN' AND i.item_type = COALESCE(c.gold_origin, c.code))) +
             (SELECT COUNT(*) FROM orders o
               WHERE o.item_type = c.code OR o.purity = c.code) +
             (SELECT COUNT(*) FROM transaction_items ti
               WHERE ti.category = c.code OR ti.purity = c.code) +
             (SELECT COUNT(*) FROM pawn_records p
               WHERE p.item_type = c.code OR p.purity = c.code) +
             (SELECT COUNT(*) FROM goldsmith_jobs gj
               WHERE gj.category = c.code OR gj.source_category = c.code OR gj.purity = c.code) +
             (SELECT COUNT(*) FROM master_categories mc
               WHERE c.category_group = 'GOLD_ORIGIN'
                 AND mc.category_group = 'GOLD_CLASS'
                 AND (mc.gold_origin = c.code OR mc.gold_origin = c.gold_origin)) AS usage_count
           FROM master_categories c
           WHERE c.is_active = 1
           ORDER BY c.category_group ASC, c.sort_order ASC, c.id ASC`
        : `SELECT c.*,
             (SELECT COUNT(*) FROM inventory_items i
               WHERE i.category = c.code OR i.purity = c.code
                 OR (c.category_group = 'GOLD_ORIGIN' AND i.item_type = COALESCE(c.gold_origin, c.code))) +
             (SELECT COUNT(*) FROM orders o
               WHERE o.item_type = c.code OR o.purity = c.code) +
             (SELECT COUNT(*) FROM transaction_items ti
               WHERE ti.category = c.code OR ti.purity = c.code) +
             (SELECT COUNT(*) FROM pawn_records p
               WHERE p.item_type = c.code OR p.purity = c.code) +
             (SELECT COUNT(*) FROM goldsmith_jobs gj
               WHERE gj.category = c.code OR gj.source_category = c.code OR gj.purity = c.code) +
             (SELECT COUNT(*) FROM master_categories mc
               WHERE c.category_group = 'GOLD_ORIGIN'
                 AND mc.category_group = 'GOLD_CLASS'
                 AND (mc.gold_origin = c.code OR mc.gold_origin = c.gold_origin)) AS usage_count
           FROM master_categories c
           ORDER BY c.category_group ASC, c.sort_order ASC, c.id ASC`
    );
    return rows.map(mapMasterCategory);
  },

  async assertActiveCategoryCode(codeRaw: unknown) {
    const code = normalizeCategoryCode(codeRaw);
    if (!code) throw new HttpError(400, 'category code required');
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT id, is_active FROM master_categories WHERE code = :code LIMIT 1`,
      { code }
    );
    if (!rows[0]) throw new HttpError(400, `Unknown master category: ${code}`);
    if (!Number(rows[0].is_active)) {
      throw new HttpError(400, `Category is inactive: ${code}`);
    }
    return code;
  },

  async createMasterCategory(data: Record<string, unknown>) {
    const code = normalizeCategoryCode(data.code);
    if (!code || !data.name_mm) throw new HttpError(400, 'code and name_mm required');
    const category_group = normalizeCategoryGroup(data.category_group);
    const gold_origin =
      data.gold_origin != null && String(data.gold_origin).trim()
        ? String(data.gold_origin).trim()
        : category_group === 'GOLD_CLASS'
          ? 'MYANMAR_GOLD'
          : category_group === 'GOLD_ORIGIN'
            ? 'MYANMAR_GOLD'
            : null;
    const name_mm = String(data.name_mm);
    const name_en = String(data.name_en || data.name_mm);
    const description =
      data.description != null && String(data.description).trim()
        ? String(data.description).slice(0, 500)
        : null;
    try {
      const [result] = await getPool().query<ResultSetHeader>(
        `INSERT INTO master_categories
           (code, name_mm, name_en, category_group, gold_origin, description, sort_order, is_active)
         VALUES (:code, :name_mm, :name_en, :category_group, :gold_origin, :description, :sort_order, :is_active)`,
        {
          code,
          name_mm,
          name_en,
          category_group,
          gold_origin,
          description,
          sort_order: num(data.sort_order),
          is_active: data.is_active === false || data.is_active === 0 ? 0 : 1,
        }
      );
      const [rows] = await getPool().query<RowDataPacket[]>(
        `SELECT * FROM master_categories WHERE id = :id`,
        { id: result.insertId }
      );
      return mapMasterCategory(rows[0]);
    } catch (err: unknown) {
      const e = err as { code?: string };
      if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, `Category code already exists: ${code}`);
      throw err;
    }
  },

  async updateMasterCategory(id: string, data: Record<string, unknown>) {
    const catId = parseId(id);
    const [existing] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM master_categories WHERE id = :id`,
      { id: catId }
    );
    if (!existing[0]) throw new HttpError(404, 'Category not found');

    const allowed = [
      'code',
      'name_mm',
      'name_en',
      'category_group',
      'gold_origin',
      'description',
      'sort_order',
      'is_active',
    ] as const;
    const sets: string[] = [];
    const params: Record<string, unknown> = { id: catId };
    for (const key of allowed) {
      if (data[key] !== undefined) {
        sets.push(`\`${key}\` = :${key}`);
        if (key === 'is_active') {
          params[key] = data[key] === false || data[key] === 0 ? 0 : 1;
        } else if (key === 'code') {
          params[key] = normalizeCategoryCode(data[key]);
        } else if (key === 'category_group') {
          params[key] = normalizeCategoryGroup(data[key]);
        } else if (key === 'gold_origin') {
          params[key] = data[key] == null || String(data[key]).trim() === '' ? null : String(data[key]).trim();
        } else if (key === 'description') {
          params[key] = data[key] == null ? null : String(data[key]).slice(0, 500);
        } else {
          params[key] = data[key];
        }
      }
    }
    if (!sets.length) throw new HttpError(400, 'No fields to update');

    // If renaming code, cascade denormalized references
    const newCode = params.code != null ? String(params.code) : null;
    const oldCode = String(existing[0].code);
    if (newCode && newCode !== oldCode) {
      const [dup] = await getPool().query<RowDataPacket[]>(
        `SELECT id FROM master_categories WHERE code = :code AND id <> :id LIMIT 1`,
        { code: newCode, id: catId }
      );
      if (dup[0]) throw new HttpError(409, `Category code already exists: ${newCode}`);
    }

    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(`UPDATE master_categories SET ${sets.join(', ')} WHERE id = :id`, params as Record<string, string | number | null>);
      if (newCode && newCode !== oldCode) {
        await conn.query(`UPDATE inventory_items SET category = :newCode WHERE category = :oldCode`, {
          newCode,
          oldCode,
        });
        await conn.query(`UPDATE inventory_items SET purity = :newCode WHERE purity = :oldCode`, {
          newCode,
          oldCode,
        });
        await conn.query(`UPDATE orders SET item_type = :newCode WHERE item_type = :oldCode`, {
          newCode,
          oldCode,
        });
        await conn.query(`UPDATE orders SET purity = :newCode WHERE purity = :oldCode`, {
          newCode,
          oldCode,
        });
        await conn.query(
          `UPDATE transaction_items SET category = :newCode WHERE category = :oldCode`,
          { newCode, oldCode }
        );
        await conn.query(
          `UPDATE transaction_items SET purity = :newCode WHERE purity = :oldCode`,
          { newCode, oldCode }
        );
        await conn.query(
          `UPDATE pawn_records SET purity = :newCode WHERE purity = :oldCode`,
          { newCode, oldCode }
        );
        await conn.query(
          `UPDATE pawn_records SET item_type = :newCode WHERE item_type = :oldCode`,
          { newCode, oldCode }
        );
        await conn.query(
          `UPDATE goldsmith_jobs SET purity = :newCode WHERE purity = :oldCode`,
          { newCode, oldCode }
        );
        await conn.query(
          `UPDATE goldsmith_jobs SET category = :newCode WHERE category = :oldCode`,
          { newCode, oldCode }
        );
        await conn.query(
          `UPDATE goldsmith_jobs SET source_category = :newCode WHERE source_category = :oldCode`,
          { newCode, oldCode }
        );
        await conn.query(
          `UPDATE daily_gold_prices SET gold_type = :newCode WHERE gold_type = :oldCode`,
          { newCode, oldCode }
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM master_categories WHERE id = :id`,
      { id: catId }
    );
    if (!rows[0]) throw new HttpError(404, 'Category not found');
    return mapMasterCategory(rows[0]);
  },

  async deleteMasterCategory(id: string) {
    const catId = parseId(id);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM master_categories WHERE id = :id`,
      { id: catId }
    );
    if (!rows[0]) throw new HttpError(404, 'Category not found');
    const code = String(rows[0].code);
    const catGroup = String(rows[0].category_group || '');
    const originVal = String(rows[0].gold_origin || code);

    const [inv] = await getPool().query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM inventory_items WHERE category = :code OR purity = :code OR (:isOrigin = 1 AND item_type = :originVal)`,
      { code, isOrigin: catGroup === 'GOLD_ORIGIN' ? 1 : 0, originVal }
    );
    const [ord] = await getPool().query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM orders WHERE item_type = :code OR purity = :code`,
      { code }
    );
    const [txnItems] = await getPool().query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM transaction_items WHERE category = :code OR purity = :code`,
      { code }
    );
    const [pawns] = await getPool().query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM pawn_records WHERE item_type = :code OR purity = :code`,
      { code }
    );
    const [jobs] = await getPool().query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM goldsmith_jobs WHERE category = :code OR source_category = :code OR purity = :code`,
      { code }
    );
    const [linkedCats] = await getPool().query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM master_categories WHERE category_group = 'GOLD_CLASS' AND (gold_origin = :code OR gold_origin = :originVal)`,
      { code, originVal }
    );
    const usage =
      Number(inv[0]?.cnt || 0) +
      Number(ord[0]?.cnt || 0) +
      Number(txnItems[0]?.cnt || 0) +
      Number(pawns[0]?.cnt || 0) +
      Number(jobs[0]?.cnt || 0) +
      (catGroup === 'GOLD_ORIGIN' ? Number(linkedCats[0]?.cnt || 0) : 0);
    if (usage > 0) {
      throw new HttpError(
        400,
        `ဤအမျိုးအစား (${code}) ကို စာရင်း ${usage} ခုတွင် အသုံးပြုနေဆဲဖြစ်သောကြောင့် ဖျက်၍မရပါ။`
      );
    }

    const [result] = await getPool().query<ResultSetHeader>(
      `DELETE FROM master_categories WHERE id = :id`,
      { id: catId }
    );
    if (result.affectedRows === 0) throw new HttpError(404, 'Category not found');
    return { mode: 'deleted' as const, usage: 0, category: null, message: 'Deleted' };
  },

  async listPermissionModules() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM permission_modules ORDER BY sort_order ASC, id ASC`
    );
    return rows.map(mapPermissionModule);
  },

  async listPermissionsByRole(role: string) {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT rp.*, pm.name_mm, pm.name_en
       FROM role_permissions rp
       LEFT JOIN permission_modules pm ON pm.module_key = rp.module_key
       WHERE rp.role = :role
       ORDER BY pm.sort_order ASC, rp.module_key ASC`,
      { role }
    );
    return rows.map(mapRolePermission);
  },

  async listAllRolePermissions() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT rp.*, pm.name_mm, pm.name_en
       FROM role_permissions rp
       LEFT JOIN permission_modules pm ON pm.module_key = rp.module_key
       ORDER BY rp.role ASC, pm.sort_order ASC`
    );
    return rows.map(mapRolePermission);
  },

  async updateRolePermission(
    role: string,
    moduleKey: string,
    flags: { can_create?: boolean; can_read?: boolean; can_update?: boolean; can_delete?: boolean }
  ) {
    const [existing] = await getPool().query<RowDataPacket[]>(
      `SELECT id FROM role_permissions WHERE role = :role AND module_key = :module LIMIT 1`,
      { role, module: moduleKey }
    );
    if (!existing[0]) {
      await getPool().query(
        `INSERT INTO role_permissions (role, module_key, can_create, can_read, can_update, can_delete)
         VALUES (:role, :module_key, :c, :r, :u, :d)`,
        {
          role,
          module_key: moduleKey,
          c: flags.can_create ? 1 : 0,
          r: flags.can_read ? 1 : 0,
          u: flags.can_update ? 1 : 0,
          d: flags.can_delete ? 1 : 0,
        }
      );
    } else {
      const sets: string[] = [];
      const params: Record<string, unknown> = { role, module: moduleKey };
      for (const key of ['can_create', 'can_read', 'can_update', 'can_delete'] as const) {
        if (flags[key] !== undefined) {
          sets.push(`${key} = :${key}`);
          params[key] = flags[key] ? 1 : 0;
        }
      }
      if (sets.length) {
        await getPool().query(
          `UPDATE role_permissions SET ${sets.join(', ')} WHERE role = :role AND module_key = :module`,
          params as any
        );
      }
    }
    return this.listPermissionsByRole(role);
  },

  async bulkUpdateRolePermissions(
    role: string,
    rows: Array<{
      module_key: string;
      can_create: boolean;
      can_read: boolean;
      can_update: boolean;
      can_delete: boolean;
    }>
  ) {
    for (const row of rows) {
      await this.updateRolePermission(role, row.module_key, row);
    }
    return this.listPermissionsByRole(role);
  },

  async listPrices() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM daily_gold_prices ORDER BY id ASC`
    );
    return rows.map(mapPrice);
  },

  async updateGoldPrice(goldType: string, sellPrice: number, buyPrice?: number) {
    const pool = getPool();
    const updates =
      goldType === 'MEELIN'
        ? derivedPricesFromMeelin(sellPrice, buyPrice)
        : [
            {
              gold_type: goldType,
              sellPrice,
              buyPrice: buyPrice ?? Math.max(0, sellPrice - 50000),
            },
          ];

    for (const u of updates) {
      await pool.query(
        `UPDATE daily_gold_prices
         SET price_per_kyat = :sell,
             buy_price_per_kyat = :buy,
             updated_at = NOW()
         WHERE gold_type = :type`,
        { sell: u.sellPrice, buy: u.buyPrice, type: u.gold_type }
      );
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM daily_gold_prices WHERE gold_type = :type LIMIT 1`,
      { type: goldType }
    );
    if (!rows[0]) throw new HttpError(404, 'Gold type not found');
    await this.revalueInStockInventory();
    return mapPrice(rows[0]);
  },

  async updateGoldPricesBulk(
    updates: Array<{ gold_type: string; sellPrice: number; buyPrice?: number }>
  ) {
    const expanded: Array<{ gold_type: string; sellPrice: number; buyPrice: number }> = [];
    for (const u of updates) {
      if (u.gold_type === 'MEELIN') {
        expanded.push(...derivedPricesFromMeelin(u.sellPrice, u.buyPrice));
      } else {
        expanded.push({
          gold_type: u.gold_type,
          sellPrice: u.sellPrice,
          buyPrice: u.buyPrice ?? Math.max(0, u.sellPrice - 50000),
        });
      }
    }
    // Dedupe by gold_type (last wins)
    const byType = new Map<string, { gold_type: string; sellPrice: number; buyPrice: number }>();
    for (const row of expanded) byType.set(row.gold_type, row);

    const results = [];
    for (const u of byType.values()) {
      const pool = getPool();
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE daily_gold_prices
         SET price_per_kyat = :sell,
             buy_price_per_kyat = :buy,
             updated_at = NOW()
         WHERE gold_type = :type`,
        { sell: u.sellPrice, buy: u.buyPrice, type: u.gold_type }
      );
      if (result.affectedRows === 0) throw new HttpError(404, `Gold type not found: ${u.gold_type}`);
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM daily_gold_prices WHERE gold_type = :type LIMIT 1`,
        { type: u.gold_type }
      );
      results.push(mapPrice(rows[0]));
    }
    await this.revalueInStockInventory();
    return results;
  },

  getLivePriceForPurity(prices: ReturnType<typeof mapPrice>[], purity: string): number {
    const specific = prices.find((p) => p.gold_type === purity);
    if (specific && specific.price_per_kyat > 0) return specific.price_per_kyat;
    if (isThaiPurityCode(purity)) {
      const thaiRow = prices.find((p) => p.gold_type === 'THAI_GOLD');
      if (thaiRow && thaiRow.price_per_kyat > 0) return thaiRow.price_per_kyat;
      const meelin = prices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 5750000;
      return Math.round(meelin * 0.965);
    }
    const meelin = prices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 5750000;
    const derived = derivePriceFromMeelin(meelin, purity);
    return derived > 0 ? derived : meelin;
  },

  getBuyPriceForPurity(prices: ReturnType<typeof mapPrice>[], purity: string): number {
    const specific = prices.find((p) => p.gold_type === purity);
    if (specific?.buy_price_per_kyat && specific.buy_price_per_kyat > 0) {
      return specific.buy_price_per_kyat;
    }
    if (isThaiPurityCode(purity)) {
      const thaiRow = prices.find((p) => p.gold_type === 'THAI_GOLD');
      if (thaiRow?.buy_price_per_kyat && thaiRow.buy_price_per_kyat > 0) {
        return thaiRow.buy_price_per_kyat;
      }
      const meelinBuy =
        prices.find((p) => p.gold_type === 'MEELIN')?.buy_price_per_kyat || 5700000;
      return Math.round(meelinBuy * 0.965);
    }
    const meelinBuy =
      prices.find((p) => p.gold_type === 'MEELIN')?.buy_price_per_kyat || 5700000;
    const derived = derivePriceFromMeelin(meelinBuy, purity);
    return derived > 0 ? derived : meelinBuy;
  },

  async allocateUniqueBarcode(): Promise<string> {
    for (let i = 0; i < 20; i++) {
      const code = generateBarcode();
      const [rows] = await getPool().query<RowDataPacket[]>(
        `SELECT id FROM inventory_items WHERE barcode = :code LIMIT 1`,
        { code }
      );
      if (!rows[0]) return code;
    }
    return Date.now().toString().slice(-8);
  },

  /** Recalculate selling_price_estimated (and Thai selling_price_baht) for all IN_STOCK items from live daily prices & shop settings. */
  async revalueInStockInventory() {
    const [prices, settings, categories] = await Promise.all([
      this.listPrices(),
      this.getShopSettings(),
      this.listMasterCategories(false),
    ]);
    const pure16 = prices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 5750000;
    const thaiRate = this.getLivePriceForPurity(prices, 'THAI_GOLD');
    const thaiBahtRate = Number(settings.thai_gold_baht) > 0 ? Number(settings.thai_gold_baht) : 65000;
    const bahtMmkRate = Number(settings.baht_mmk_rate) > 0 ? Number(settings.baht_mmk_rate) : 100000 / 765;

    const isThaiRow = (purity?: string, itemType?: string): boolean => {
      if (itemType === 'THAI_GOLD') return true;
      const code = String(purity || '').trim();
      if (!code) return false;
      const cls = categories.find((c) => c.category_group === 'GOLD_CLASS' && c.code === code);
      if (cls?.gold_origin) {
        if (cls.gold_origin === 'THAI_GOLD' || cls.gold_origin === 'ORIGIN_THAI') return true;
        if (cls.gold_origin === 'MYANMAR_GOLD' || cls.gold_origin === 'ORIGIN_MYANMAR') return false;
        const originRow = categories.find(
          (c) =>
            c.category_group === 'GOLD_ORIGIN' &&
            (c.code === cls.gold_origin || c.gold_origin === cls.gold_origin)
        );
        if (originRow) return originRow.gold_origin === 'THAI_GOLD';
      }
      return isThaiPurityCode(code, itemType);
    };

    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM inventory_items WHERE status = 'IN_STOCK'`
    );
    for (const row of rows) {
      if (isThaiRow(row.purity, row.item_type)) {
        const kyatToGrams = Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
        const grams =
          num(row.thai_weight_unit) > 0
            ? num(row.thai_weight_unit)
            : kpyToGrams(
                {
                  kyat: num(row.net_weight_kyat || row.weight_kyat),
                  pae: num(row.net_weight_pae || row.weight_pae),
                  yway: num(row.net_weight_yway || row.weight_yway),
                },
                kyatToGrams
              );
        if (grams > 0) {
          const itemRate = num(row.baht_mmk_rate) > 0 ? num(row.baht_mmk_rate) : bahtMmkRate;
          const craftFeeBaht =
            num(row.craftsmanship_fee_baht) > 0 || num(row.craftsmanship_fee) === 0
              ? num(row.craftsmanship_fee_baht)
              : Number((num(row.craftsmanship_fee) / itemRate).toFixed(2));
          const craftProfitBaht =
            num(row.craftsmanship_profit_fee_baht) > 0 || num(row.craftsmanship_profit_fee) === 0
              ? num(row.craftsmanship_profit_fee_baht)
              : Number((num(row.craftsmanship_profit_fee) / itemRate).toFixed(2));
          const craftTotalBaht = craftFeeBaht + craftProfitBaht;
          const thaiCalc = calculateThaiGoldPrice(grams, thaiBahtRate, craftTotalBaht);
          const sellBaht = thaiCalc.totalPrice;
          const craftFeeMmk = Math.round(craftFeeBaht * bahtMmkRate);
          const craftProfitMmk = Math.round(craftProfitBaht * bahtMmkRate);
          const sellMmk = Math.round(sellBaht * bahtMmkRate);

          await getPool().query(
            `UPDATE inventory_items
             SET selling_price_baht = :sellBaht,
                 selling_price_estimated = :sellMmk,
                 craftsmanship_fee_baht = :craftFeeBaht,
                 craftsmanship_profit_fee_baht = :craftProfitBaht,
                 craftsmanship_fee = :craftFeeMmk,
                 craftsmanship_profit_fee = :craftProfitMmk,
                 baht_mmk_rate = :bahtMmkRate,
                 thai_gold_baht_snapshot = :thaiBahtRate
             WHERE id = :id`,
            {
              sellBaht,
              sellMmk,
              craftFeeBaht,
              craftProfitBaht,
              craftFeeMmk,
              craftProfitMmk,
              bahtMmkRate,
              thaiBahtRate,
              id: row.id,
            }
          );
        }
        continue;
      }

      const net: WeightKPY = {
        kyat: num(row.net_weight_kyat),
        pae: num(row.net_weight_pae),
        yway: num(row.net_weight_yway),
      };
      const specific = this.getLivePriceForPurity(prices, row.purity);
      // Myanmar: ရွှေတန်ဖိုး + စုစုပေါင်းလက်ခ + ကျောက်ဖိုးစုစုပေါင်း
      const craftTotal =
        num(row.craftsmanship_fee) + num(row.craftsmanship_profit_fee);
      const stoneTotal = num(row.stone_price) + num(row.stone_profit_price);
      const estimated = estimateSellingPrice({
        purity: row.purity,
        itemType: row.item_type,
        netWeight: net,
        thaiWeightUnit: row.thai_weight_unit != null ? num(row.thai_weight_unit) : null,
        craftsmanshipFee: craftTotal,
        stonePrice: stoneTotal,
        pricePerKyat16Pe: pure16,
        specificSellPrice: specific,
        thaiRatePerKyat: thaiRate,
      });
      await getPool().query(
        `UPDATE inventory_items SET selling_price_estimated = :price WHERE id = :id`,
        { price: estimated, id: row.id }
      );
    }
    return { updated: rows.length };
  },

  calcValuation(body: Record<string, unknown>) {
    const weight = (body.weight as WeightKPY) || { kyat: 0, pae: 0, yway: 0 };
    const deductionPae = num(body.deduction_pae);
    const deductionYway = num(body.deduction_yway);
    const net =
      deductionPae || deductionYway
        ? calculateNetWeight(weight, deductionPae, deductionYway)
        : ((body.net_weight as WeightKPY) || weight);
    const purity = String(body.purity || 'MEELIN');
    const price16 = num(body.price_per_kyat_16pe, 5750000);
    const specific = body.specific_price != null ? num(body.specific_price) : undefined;
    const craft = num(body.craftsmanship_fee);
    const val = calculateGoldValuation(net, purity, price16, specific);
    return {
      net_weight: net,
      ...val,
      craftsmanship_fee: craft,
      total_with_craft: val.goldAmount + craft,
    };
  },

  calcThai(body: Record<string, unknown>) {
    return calculateThaiGoldPrice(
      num(body.unit_selector, 1),
      num(body.thai_rate_per_kyat),
      num(body.craftsmanship_fee)
    );
  },

  async listCustomers() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM customers ORDER BY id DESC`
    );
    return rows.map(mapCustomer);
  },

  async addCustomer(name: string, phone: string, address: string, nrc = '') {
    const [result] = await getPool().query<ResultSetHeader>(
      `INSERT INTO customers (name, phone, nrc, address, outstanding_balance)
       VALUES (:name, :phone, :nrc, :address, 0)`,
      { name, phone, nrc: nrc || null, address }
    );
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM customers WHERE id = :id`,
      { id: result.insertId }
    );
    return mapCustomer(rows[0]);
  },

  async updateCustomer(id: string, data: Record<string, unknown>) {
    const customerId = parseId(id);
    const allowed = ['name', 'phone', 'nrc', 'address', 'outstanding_balance'] as const;
    const sets: string[] = [];
    const params: Record<string, unknown> = { id: customerId };
    for (const key of allowed) {
      if (data[key] !== undefined) {
        sets.push(`\`${key}\` = :${key}`);
        params[key] = data[key];
      }
    }
    if (!sets.length) throw new HttpError(400, 'No fields to update');
    await getPool().query(`UPDATE customers SET ${sets.join(', ')} WHERE id = :id`, params as any);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM customers WHERE id = :id`,
      { id: customerId }
    );
    if (!rows[0]) throw new HttpError(404, 'Customer not found');
    return mapCustomer(rows[0]);
  },

  async deleteCustomer(id: string) {
    const [result] = await getPool().query<ResultSetHeader>(
      `DELETE FROM customers WHERE id = :id`,
      { id: parseId(id) }
    );
    if (result.affectedRows === 0) throw new HttpError(404, 'Customer not found');
  },

  async findOrCreateCustomer(name: string, phone: string, address = '') {
    if (phone) {
      const [existing] = await getPool().query<RowDataPacket[]>(
        `SELECT * FROM customers WHERE phone = :phone LIMIT 1`,
        { phone }
      );
      if (existing[0]) return mapCustomer(existing[0]);
    }
    return this.addCustomer(name, phone || 'N/A', address);
  },

  async listInventory() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM inventory_items ORDER BY id DESC`
    );
    return rows.map(mapInventory);
  },

  async addInventoryItem(data: Record<string, unknown>) {
    const gross: WeightKPY = {
      kyat: num(data.weight_kyat),
      pae: num(data.weight_pae),
      yway: num(data.weight_yway),
    };
    const gemstone: WeightKPY = {
      kyat: num(data.gemstone_weight_kyat),
      pae: num(data.gemstone_weight_pae),
      yway: num(data.gemstone_weight_yway),
    };
    const craftDedPae = num(data.craft_deduction_pae ?? data.deduction_pae);
    const craftDedYway = num(data.craft_deduction_yway ?? data.deduction_yway);
    const profitDedPae = num(data.profit_deduction_pae);
    const profitDedYway = num(data.profit_deduction_yway);
    const totalDedPae = craftDedPae + profitDedPae;
    const totalDedYway = craftDedYway + profitDedYway;
    const net =
      data.net_weight_kyat != null
        ? {
            kyat: num(data.net_weight_kyat),
            pae: num(data.net_weight_pae),
            yway: num(data.net_weight_yway),
          }
        : calculateNetFromParts(gross, gemstone, totalDedPae, totalDedYway);

    const [prices, settings] = await Promise.all([
      this.listPrices(),
      this.getShopSettings(),
    ]);
    const pure16 = prices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 5750000;
    const purity = String(data.purity || 'MEELIN');
    const itemType = String(data.item_type ?? 'MYANMAR_GOLD');
    const isThai = isThaiPurityCode(purity, itemType);
    const thaiUnit = data.thai_weight_unit != null ? num(data.thai_weight_unit) : null;
    const liveThaiBahtRate = Number(settings.thai_gold_baht) > 0 ? Number(settings.thai_gold_baht) : 65000;
    const liveBahtMmkRate = Number(settings.baht_mmk_rate) > 0 ? Number(settings.baht_mmk_rate) : 100000 / 765;

    let craftFee = num(data.craftsmanship_fee);
    let craftProfitFee = num(data.craftsmanship_profit_fee);
    let craftFeeBaht = num(data.craftsmanship_fee_baht);
    let craftProfitFeeBaht = num(data.craftsmanship_profit_fee_baht);
    let sellingPriceBaht = num(data.selling_price_baht);
    let bahtMmkRateVal: number | null =
      data.baht_mmk_rate != null ? num(data.baht_mmk_rate) : null;
    let thaiGoldBahtSnap: number | null =
      data.thai_gold_baht_snapshot != null ? num(data.thai_gold_baht_snapshot) : null;

    const stoneTotal = num(data.stone_price) + num(data.stone_profit_price);
    let estimated: number;

    if (isThai && thaiUnit && thaiUnit > 0) {
      const thaiCalc = calculateThaiGoldPrice(
        thaiUnit,
        liveThaiBahtRate,
        craftFeeBaht + craftProfitFeeBaht
      );
      sellingPriceBaht = thaiCalc.totalPrice;
      craftFee = Math.round(craftFeeBaht * liveBahtMmkRate);
      craftProfitFee = Math.round(craftProfitFeeBaht * liveBahtMmkRate);
      estimated = Math.round(sellingPriceBaht * liveBahtMmkRate);
      bahtMmkRateVal = liveBahtMmkRate;
      thaiGoldBahtSnap = liveThaiBahtRate;
    } else {
      const craftTotal = craftFee + craftProfitFee;
      estimated =
        data.selling_price_estimated != null && num(data.selling_price_estimated) > 0
          ? num(data.selling_price_estimated)
          : estimateSellingPrice({
              purity,
              itemType,
              netWeight: net,
              thaiWeightUnit: thaiUnit,
              craftsmanshipFee: craftTotal,
              stonePrice: stoneTotal,
              pricePerKyat16Pe: pure16,
              specificSellPrice: this.getLivePriceForPurity(prices, purity),
              thaiRatePerKyat: this.getLivePriceForPurity(prices, 'THAI_GOLD'),
            });
    }

    const quantity = isThai
      ? Math.max(1, Math.min(500, Math.floor(num(data.quantity) || 1)))
      : 1;

    const barcode =
      data.barcode && String(data.barcode).trim()
        ? String(data.barcode).trim()
        : await this.allocateUniqueBarcode();

    if (!isThai) {
      const [existing] = await getPool().query<RowDataPacket[]>(
        `SELECT id FROM inventory_items WHERE barcode = :code LIMIT 1`,
        { code: barcode }
      );
      if (existing[0]) {
        throw new HttpError(400, `Barcode "${barcode}" already exists`);
      }
    }

    const category = await this.assertActiveCategoryCode(data.category);

    const insertParams = {
      barcode,
      category,
      name: data.name,
      name_mm: data.name_mm,
      weight_kyat: gross.kyat,
      weight_pae: gross.pae,
      weight_yway: gross.yway,
      gemstone_weight_kyat: gemstone.kyat,
      gemstone_weight_pae: gemstone.pae,
      gemstone_weight_yway: gemstone.yway,
      craft_deduction_pae: craftDedPae,
      craft_deduction_yway: craftDedYway,
      profit_deduction_pae: profitDedPae,
      profit_deduction_yway: profitDedYway,
      deduction_pae: totalDedPae,
      deduction_yway: totalDedYway,
      net_weight_kyat: net.kyat,
      net_weight_pae: net.pae,
      net_weight_yway: net.yway,
      purity,
      item_type: itemType,
      thai_weight_unit: thaiUnit,
      craftsmanship_fee: craftFee,
      craftsmanship_profit_fee: craftProfitFee,
      stone_price: num(data.stone_price),
      stone_profit_price: num(data.stone_profit_price),
      selling_price_estimated: estimated,
      craftsmanship_fee_baht: craftFeeBaht,
      craftsmanship_profit_fee_baht: craftProfitFeeBaht,
      selling_price_baht: sellingPriceBaht,
      baht_mmk_rate: bahtMmkRateVal,
      thai_gold_baht_snapshot: thaiGoldBahtSnap,
      status: data.status ?? 'IN_STOCK',
      image_url: data.image_url ?? null,
    };

    const insertSql = `INSERT INTO inventory_items (
        barcode, category, name, name_mm,
        weight_kyat, weight_pae, weight_yway,
        gemstone_weight_kyat, gemstone_weight_pae, gemstone_weight_yway,
        craft_deduction_pae, craft_deduction_yway,
        profit_deduction_pae, profit_deduction_yway,
        deduction_pae, deduction_yway,
        net_weight_kyat, net_weight_pae, net_weight_yway,
        purity, item_type, thai_weight_unit, craftsmanship_fee, craftsmanship_profit_fee, stone_price, stone_profit_price, selling_price_estimated,
        craftsmanship_fee_baht, craftsmanship_profit_fee_baht, selling_price_baht, baht_mmk_rate, thai_gold_baht_snapshot,
        status, image_url
      ) VALUES (
        :barcode, :category, :name, :name_mm,
        :weight_kyat, :weight_pae, :weight_yway,
        :gemstone_weight_kyat, :gemstone_weight_pae, :gemstone_weight_yway,
        :craft_deduction_pae, :craft_deduction_yway,
        :profit_deduction_pae, :profit_deduction_yway,
        :deduction_pae, :deduction_yway,
        :net_weight_kyat, :net_weight_pae, :net_weight_yway,
        :purity, :item_type, :thai_weight_unit, :craftsmanship_fee, :craftsmanship_profit_fee, :stone_price, :stone_profit_price, :selling_price_estimated,
        :craftsmanship_fee_baht, :craftsmanship_profit_fee_baht, :selling_price_baht, :baht_mmk_rate, :thai_gold_baht_snapshot,
        :status, :image_url
      )`;

    let firstId: number | null = null;
    for (let i = 0; i < quantity; i++) {
      const [result] = await getPool().query<ResultSetHeader>(insertSql, insertParams as any);
      if (firstId == null) firstId = result.insertId;
    }

    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM inventory_items WHERE id = :id`,
      { id: firstId }
    );
    return mapInventory(rows[0]);
  },

  async updateInventoryItem(id: string, updates: Record<string, unknown>) {
    const itemId = parseId(id);
    const allowed = [
      'barcode', 'category', 'name', 'name_mm',
      'weight_kyat', 'weight_pae', 'weight_yway',
      'gemstone_weight_kyat', 'gemstone_weight_pae', 'gemstone_weight_yway',
      'craft_deduction_pae', 'craft_deduction_yway',
      'profit_deduction_pae', 'profit_deduction_yway',
      'deduction_pae', 'deduction_yway',
      'net_weight_kyat', 'net_weight_pae', 'net_weight_yway',
      'purity', 'item_type', 'thai_weight_unit', 'craftsmanship_fee', 'craftsmanship_profit_fee', 'stone_price', 'stone_profit_price',
      'selling_price_estimated',
      'craftsmanship_fee_baht', 'craftsmanship_profit_fee_baht', 'selling_price_baht', 'baht_mmk_rate', 'thai_gold_baht_snapshot',
      'status', 'image_url',
    ] as const;

    if (updates.category !== undefined) {
      updates.category = await this.assertActiveCategoryCode(updates.category);
    }

    const sets: string[] = [];
    const params: Record<string, unknown> = { id: itemId };
    for (const key of allowed) {
      if (updates[key] !== undefined) {
        sets.push(`\`${key}\` = :${key}`);
        params[key] = updates[key];
      }
    }
    if (!sets.length) throw new HttpError(400, 'No fields to update');

    await getPool().query(`UPDATE inventory_items SET ${sets.join(', ')} WHERE id = :id`, params as any);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM inventory_items WHERE id = :id`,
      { id: itemId }
    );
    if (!rows[0]) throw new HttpError(404, 'Inventory item not found');
    return mapInventory(rows[0]);
  },

  async addInventoryItemQuantity(id: string, quantityRaw: unknown) {
    const itemId = parseId(id);
    const quantity = Math.max(1, Math.min(500, Math.floor(num(quantityRaw) || 0)));
    if (!(quantity > 0)) {
      throw new HttpError(400, 'Quantity must be at least 1');
    }
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM inventory_items WHERE id = :id LIMIT 1`,
      { id: itemId }
    );
    const src = rows[0];
    if (!src) throw new HttpError(404, 'Inventory item not found');

    const insertSql = `INSERT INTO inventory_items (
        barcode, category, name, name_mm,
        weight_kyat, weight_pae, weight_yway,
        gemstone_weight_kyat, gemstone_weight_pae, gemstone_weight_yway,
        craft_deduction_pae, craft_deduction_yway,
        profit_deduction_pae, profit_deduction_yway,
        deduction_pae, deduction_yway,
        net_weight_kyat, net_weight_pae, net_weight_yway,
        purity, item_type, thai_weight_unit, craftsmanship_fee, craftsmanship_profit_fee, stone_price, stone_profit_price, selling_price_estimated,
        craftsmanship_fee_baht, craftsmanship_profit_fee_baht, selling_price_baht, baht_mmk_rate, thai_gold_baht_snapshot,
        status, image_url
      ) VALUES (
        :barcode, :category, :name, :name_mm,
        :weight_kyat, :weight_pae, :weight_yway,
        :gemstone_weight_kyat, :gemstone_weight_pae, :gemstone_weight_yway,
        :craft_deduction_pae, :craft_deduction_yway,
        :profit_deduction_pae, :profit_deduction_yway,
        :deduction_pae, :deduction_yway,
        :net_weight_kyat, :net_weight_pae, :net_weight_yway,
        :purity, :item_type, :thai_weight_unit, :craftsmanship_fee, :craftsmanship_profit_fee, :stone_price, :stone_profit_price, :selling_price_estimated,
        :craftsmanship_fee_baht, :craftsmanship_profit_fee_baht, :selling_price_baht, :baht_mmk_rate, :thai_gold_baht_snapshot,
        'IN_STOCK', :image_url
      )`;

    const insertParams = {
      barcode: src.barcode,
      category: src.category,
      name: src.name,
      name_mm: src.name_mm,
      weight_kyat: num(src.weight_kyat),
      weight_pae: num(src.weight_pae),
      weight_yway: num(src.weight_yway),
      gemstone_weight_kyat: num(src.gemstone_weight_kyat),
      gemstone_weight_pae: num(src.gemstone_weight_pae),
      gemstone_weight_yway: num(src.gemstone_weight_yway),
      craft_deduction_pae: num(src.craft_deduction_pae),
      craft_deduction_yway: num(src.craft_deduction_yway),
      profit_deduction_pae: num(src.profit_deduction_pae),
      profit_deduction_yway: num(src.profit_deduction_yway),
      deduction_pae: num(src.deduction_pae),
      deduction_yway: num(src.deduction_yway),
      net_weight_kyat: num(src.net_weight_kyat),
      net_weight_pae: num(src.net_weight_pae),
      net_weight_yway: num(src.net_weight_yway),
      purity: src.purity,
      item_type: src.item_type,
      thai_weight_unit: src.thai_weight_unit != null ? num(src.thai_weight_unit) : null,
      craftsmanship_fee: num(src.craftsmanship_fee),
      craftsmanship_profit_fee: num(src.craftsmanship_profit_fee),
      stone_price: num(src.stone_price),
      stone_profit_price: num(src.stone_profit_price),
      selling_price_estimated: num(src.selling_price_estimated),
      craftsmanship_fee_baht: num(src.craftsmanship_fee_baht),
      craftsmanship_profit_fee_baht: num(src.craftsmanship_profit_fee_baht),
      selling_price_baht: num(src.selling_price_baht),
      baht_mmk_rate: src.baht_mmk_rate != null ? num(src.baht_mmk_rate) : null,
      thai_gold_baht_snapshot:
        src.thai_gold_baht_snapshot != null ? num(src.thai_gold_baht_snapshot) : null,
      image_url: src.image_url ?? null,
    };

    const createdIds: number[] = [];
    for (let i = 0; i < quantity; i++) {
      const [res] = await getPool().query<ResultSetHeader>(insertSql, insertParams as any);
      createdIds.push(res.insertId);
    }

    await this.revalueInStockInventory();

    const [newRows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM inventory_items WHERE id IN (${createdIds.map(() => '?').join(',')})`,
      createdIds
    );
    return newRows.map(mapInventory);
  },

  async deleteInventoryItem(id: string) {
    const [result] = await getPool().query<ResultSetHeader>(
      `DELETE FROM inventory_items WHERE id = :id`,
      { id: parseId(id) }
    );
    if (result.affectedRows === 0) throw new HttpError(404, 'Inventory item not found');
  },

  async listTransactions() {
    const pool = getPool();
    const [txns] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM transactions ORDER BY id DESC`
    );
    if (!txns.length) return [];
    const ids = txns.map((t) => t.id);
    const [items] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM transaction_items WHERE transaction_id IN (${ids.map(() => '?').join(',')})`,
      ids
    );
    const byTxn = new Map<number, ReturnType<typeof mapTxnItem>[]>();
    for (const item of items) {
      const list = byTxn.get(item.transaction_id) ?? [];
      list.push(mapTxnItem(item));
      byTxn.set(item.transaction_id, list);
    }
    return txns.map((t) => mapTxn(t, byTxn.get(t.id) ?? []));
  },

  /** Load one voucher + line items (avoid listTransactions after create). */
  async getTransactionById(id: string | number) {
    const txnId = typeof id === 'number' ? id : parseId(id);
    const pool = getPool();
    const [txns] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM transactions WHERE id = :id LIMIT 1`,
      { id: txnId }
    );
    if (!txns[0]) return null;
    const [items] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM transaction_items WHERE transaction_id = :id`,
      { id: txnId }
    );
    return mapTxn(
      txns[0],
      items.map((item) => mapTxnItem(item))
    );
  },

  async createTransaction(data: Record<string, unknown>) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const prices = await this.listPrices();
      const pure16 = prices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 5750000;
      const txnType = String(data.transaction_type || 'SALE');
      const items = Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : [];

      // Server-side recompute line items from live rates when possible
      let craftTotal = 0;
      let stoneTotal = 0;
      let itemsTotal = 0;
      const normalizedItems: Record<string, unknown>[] = [];

      for (const raw of items) {
        const weight = (raw.weight as WeightKPY) || { kyat: 0, pae: 0, yway: 0 };
        const gemstone = (raw.gemstone_weight as WeightKPY) || {
          kyat: num(raw.gemstone_weight_kyat),
          pae: num(raw.gemstone_weight_pae),
          yway: num(raw.gemstone_weight_yway),
        };
        const net =
          (raw.net_weight as WeightKPY) ||
          calculateNetFromParts(weight, gemstone, num(raw.deduction_pae), num(raw.deduction_yway));
        const purity = String(raw.purity || 'MEELIN');
        const craft = num(raw.craftsmanship_fee);
        const stonePrice = num(raw.stone_price);
        const itemType = String(raw.item_type ?? 'MYANMAR_GOLD');
        let snapshot = num(raw.gold_price_snapshot);
        let goldAmount = num(raw.gold_amount);
        let subtotal = num(raw.subtotal);

        if (txnType === 'PURCHASE' || (txnType === 'EXCHANGE' && raw.line_role === 'TRADE_IN')) {
          snapshot = snapshot > 0 ? snapshot : this.getBuyPriceForPurity(prices, purity);
          const netYway = kpyToYway(net.kyat, net.pae, net.yway);
          goldAmount = Math.round((netYway / 128) * snapshot);
          subtotal = goldAmount;
        } else if (txnType === 'SHOP_OUT' || txnType === 'OTHER_IN') {
          // ဆိုင်ထုတ် / အခြားရွှေအဝင် — no sale valuation; keep client snapshot / zero money
          snapshot = snapshot > 0 ? snapshot : this.getLivePriceForPurity(prices, purity);
          goldAmount = goldAmount > 0 ? goldAmount : 0;
          subtotal = 0;
        } else if (txnType === 'SALE' || txnType === 'EXCHANGE') {
          const breakdown = calculateSaleLineBreakdown({
            purity,
            itemType,
            netWeight: net,
            thaiWeightUnit: raw.thai_weight_unit != null ? num(raw.thai_weight_unit) : null,
            craftsmanshipFee: craft,
            stonePrice,
            pricePerKyat16Pe: pure16,
            specificSellPrice:
              snapshot > 0 ? snapshot : this.getLivePriceForPurity(prices, purity),
            thaiRatePerKyat: this.getLivePriceForPurity(prices, 'THAI_GOLD'),
          });
          snapshot = breakdown.effectivePricePerKyat;
          goldAmount = breakdown.goldAmount;
          subtotal = breakdown.lineSubtotal;
        }

        craftTotal += craft;
        stoneTotal += stonePrice;
        itemsTotal += subtotal;
        normalizedItems.push({
          ...raw,
          weight,
          gemstone_weight: gemstone,
          net_weight: net,
          purity,
          craftsmanship_fee: craft,
          stone_price: stonePrice,
          gold_amount: goldAmount,
          gold_price_snapshot: snapshot,
          subtotal,
          item_type: itemType,
        });
      }

      const discount = num(data.discount_amount);
      const tax = num(data.tax_amount);
      let totalAmount = num(data.total_amount);
      if (txnType === 'SALE') {
        totalAmount = Math.max(0, itemsTotal - discount + tax);
        if (num(data.total_amount) >= 0 && data.use_client_total === true) {
          totalAmount = Math.max(0, num(data.total_amount));
        }
      } else if (txnType === 'PURCHASE') {
        totalAmount = itemsTotal;
      } else if (txnType === 'SHOP_OUT' || txnType === 'OTHER_IN') {
        totalAmount = 0;
      } else if (txnType === 'EXCHANGE') {
        // Net: sale lines − trade-in lines (client may override with computed total)
        const saleSum = normalizedItems
          .filter((i) => i.line_role !== 'TRADE_IN')
          .reduce((s, i) => s + num(i.subtotal), 0);
        const tradeSum = normalizedItems
          .filter((i) => i.line_role === 'TRADE_IN')
          .reduce((s, i) => s + num(i.subtotal), 0);
        totalAmount = Math.max(0, saleSum - tradeSum - discount + tax);
        if (data.use_client_total === true && data.total_amount !== undefined) {
          totalAmount = Math.max(0, num(data.total_amount));
        }
      }

      const paidAmount =
        data.paid_amount !== undefined ? num(data.paid_amount) : totalAmount;
      const remainingAmount = Math.max(0, totalAmount - paidAmount);
      const interestRate = num(data.interest_rate);
      const isInstallment = Boolean(data.is_installment) || interestRate > 0;
      let creditDueDate =
        data.credit_due_date && String(data.credit_due_date).slice(0, 10);
      if (!creditDueDate && remainingAmount > 0) {
        const due = new Date();
        due.setDate(due.getDate() + (isInstallment ? 30 : 7));
        creditDueDate = due.toISOString().slice(0, 10);
      }

      const customerId = parseOptionalId(data.customer_id);
      const invoiceNo =
        data.invoice_no && String(data.invoice_no).trim()
          ? String(data.invoice_no)
          : generateInvoiceNo(
              txnType === 'PURCHASE'
                ? 'PUR'
                : txnType === 'EXCHANGE'
                  ? 'EXC'
                  : txnType === 'SHOP_OUT'
                    ? 'OUT'
                    : txnType === 'OTHER_IN'
                      ? 'OTH'
                      : 'INV'
            );

      const [result] = await conn.query<ResultSetHeader>(
        `INSERT INTO transactions (
          invoice_no, customer_id, customer_name, customer_phone, transaction_type,
          gold_price_snapshot, craftsmanship_total, stone_total, discount_amount, tax_amount,
          total_amount, paid_amount, remaining_amount, interest_rate, credit_due_date, is_installment,
          payment_method, notes
        ) VALUES (
          :invoice_no, :customer_id, :customer_name, :customer_phone, :transaction_type,
          :gold_price_snapshot, :craftsmanship_total, :stone_total, :discount_amount, :tax_amount,
          :total_amount, :paid_amount, :remaining_amount, :interest_rate, :credit_due_date, :is_installment,
          :payment_method, :notes
        )`,
        {
          invoice_no: invoiceNo,
          customer_id: customerId,
          customer_name: data.customer_name,
          customer_phone: data.customer_phone ?? null,
          transaction_type: txnType,
          gold_price_snapshot: num(data.gold_price_snapshot) || pure16,
          craftsmanship_total: craftTotal || num(data.craftsmanship_total),
          stone_total: stoneTotal,
          discount_amount: discount,
          tax_amount: tax,
          total_amount: totalAmount,
          paid_amount: paidAmount,
          remaining_amount: remainingAmount,
          interest_rate: interestRate,
          credit_due_date: creditDueDate || null,
          is_installment: isInstallment ? 1 : 0,
          payment_method: data.payment_method ?? 'CASH',
          notes: data.notes ?? null,
        } as any
      );

      const txnId = result.insertId;
      const addToStock =
        txnType !== 'PURCHASE' &&
        txnType !== 'SHOP_OUT' &&
        txnType !== 'OTHER_IN' &&
        data.add_to_stock !== false; // purchase/shop_out/other_in never stocks; exchange trade-in does

      for (const raw of normalizedItems) {
        const weight = (raw.weight as WeightKPY) || { kyat: 0, pae: 0, yway: 0 };
        const gemstone = (raw.gemstone_weight as WeightKPY) || { kyat: 0, pae: 0, yway: 0 };
        const net = (raw.net_weight as WeightKPY) || weight;
        const itemId = parseOptionalId(raw.item_id);
        let itemBarcode =
          raw.barcode != null && String(raw.barcode).trim()
            ? String(raw.barcode).trim()
            : null;
        if (!itemBarcode && itemId) {
          const [invRows] = await conn.query<RowDataPacket[]>(
            `SELECT barcode FROM inventory_items WHERE id = :id LIMIT 1`,
            { id: itemId }
          );
          if (invRows[0]?.barcode) itemBarcode = String(invRows[0].barcode);
        }
        await conn.query(
          `INSERT INTO transaction_items (
            transaction_id, item_id, item_name, item_barcode, category,
            weight_kyat, weight_pae, weight_yway,
            gemstone_weight_kyat, gemstone_weight_pae, gemstone_weight_yway,
            net_weight_kyat, net_weight_pae, net_weight_yway,
            purity, gold_price_snapshot, gold_amount, craftsmanship_fee, stone_price, wastage_amount, subtotal, item_type,
            thai_weight_unit, line_role
          ) VALUES (
            :transaction_id, :item_id, :item_name, :item_barcode, :category,
            :weight_kyat, :weight_pae, :weight_yway,
            :gemstone_weight_kyat, :gemstone_weight_pae, :gemstone_weight_yway,
            :net_weight_kyat, :net_weight_pae, :net_weight_yway,
            :purity, :gold_price_snapshot, :gold_amount, :craftsmanship_fee, :stone_price, :wastage_amount, :subtotal, :item_type,
            :thai_weight_unit, :line_role
          )`,
          {
            transaction_id: txnId,
            item_id: itemId,
            item_name: raw.item_name,
            item_barcode: itemBarcode,
            category: raw.category,
            weight_kyat: num(weight.kyat),
            weight_pae: num(weight.pae),
            weight_yway: num(weight.yway),
            gemstone_weight_kyat: num(gemstone.kyat),
            gemstone_weight_pae: num(gemstone.pae),
            gemstone_weight_yway: num(gemstone.yway),
            net_weight_kyat: num(net.kyat),
            net_weight_pae: num(net.pae),
            net_weight_yway: num(net.yway),
            purity: raw.purity,
            gold_price_snapshot: num(raw.gold_price_snapshot),
            gold_amount: num(raw.gold_amount),
            craftsmanship_fee: num(raw.craftsmanship_fee),
            stone_price: num(raw.stone_price),
            wastage_amount: num(raw.wastage_amount),
            subtotal: num(raw.subtotal),
            item_type: raw.item_type ?? 'MYANMAR_GOLD',
            thai_weight_unit:
              raw.thai_weight_unit != null ? num(raw.thai_weight_unit) : null,
            line_role: raw.line_role != null ? String(raw.line_role) : null,
          } as any
        );

        // Deduct stock: mark linked inventory unit out of IN_STOCK (Thai shared-barcode = one unit row)
        if ((txnType === 'SALE' || txnType === 'EXCHANGE') && raw.line_role !== 'TRADE_IN') {
          if (!itemId) {
            throw new HttpError(
              400,
              `စတော့ (Inventory) ထဲတွင် မရှိသော ပစ္စည်း "${raw.item_name || ''}" ကို ရောင်းချ၍ မရပါ`
            );
          }
          const [invLock] = await conn.query<RowDataPacket[]>(
            `SELECT id, status, barcode, name_mm FROM inventory_items WHERE id = :id FOR UPDATE`,
            { id: itemId }
          );
          if (!invLock[0]) {
            throw new HttpError(
              404,
              `ပစ္စည်း "${raw.item_name || itemId}" ကို စတော့စာရင်းတွင် မတွေ့ရှိပါ`
            );
          }
          const st = String(invLock[0].status || '').toUpperCase();
          if (st === 'SOLD') {
            throw new HttpError(
              400,
              `ပစ္စည်း "${invLock[0].name_mm || invLock[0].barcode}" သည် ရောင်းပြီးဖြစ်နေပါသည်`
            );
          }
          if (st !== 'IN_STOCK') {
            throw new HttpError(
              400,
              `ပစ္စည်း "${invLock[0].name_mm || invLock[0].barcode}" သည် လက်ရှိ စတော့ထဲတွင် မရှိပါ (status: ${st})`
            );
          }
          const [upd] = await conn.query<ResultSetHeader>(
            `UPDATE inventory_items SET status = 'SOLD' WHERE id = :id AND status = 'IN_STOCK'`,
            { id: itemId }
          );
          if (!upd.affectedRows) {
            throw new HttpError(409, 'Stock deduct failed — item no longer in stock');
          }
        }
        if (txnType === 'SHOP_OUT') {
          if (!itemId) {
            throw new HttpError(400, 'ဆိုင်ထုတ်မည့် ပစ္စည်းသည် စတော့ထဲတွင် ရှိသော ပစ္စည်းဖြစ်ရပါမည်');
          }
          const [updOut] = await conn.query<ResultSetHeader>(
            `UPDATE inventory_items SET status = 'SHOP_OUT' WHERE id = :id AND status = 'IN_STOCK'`,
            { id: itemId }
          );
          if (!updOut.affectedRows) {
            throw new HttpError(400, 'Shop-out failed — item is not IN_STOCK');
          }
        }

        // Trade-in on exchange: return sold item to stock, or create old-gold stock (legacy)
        if (addToStock && txnType === 'EXCHANGE' && raw.line_role === 'TRADE_IN') {
          if (itemId) {
            const [soldRows] = await conn.query<RowDataPacket[]>(
              `SELECT id, status FROM inventory_items WHERE id = :id LIMIT 1`,
              { id: itemId }
            );
            if (!soldRows[0]) {
              throw new HttpError(404, 'Trade-in inventory item not found');
            }
            if (String(soldRows[0].status) !== 'SOLD') {
              throw new HttpError(
                400,
                'လဲမည့်ပစ္စည်းသည် ရောင်းပြီး (SOLD) အခြေအနေဖြစ်ရမည်'
              );
            }
            await conn.query(
              `UPDATE inventory_items SET status = 'IN_STOCK' WHERE id = :id AND status = 'SOLD'`,
              { id: itemId }
            );
          } else {
            await this.insertPurchaseStock(conn, {
              item_name: String(raw.item_name || 'ရွှေဟောင်း'),
              category: String(raw.category || 'OLD_GOLD'),
              weight,
              net,
              purity: String(raw.purity),
              item_type: String(raw.item_type ?? 'MYANMAR_GOLD'),
              gold_price_snapshot: num(raw.gold_price_snapshot),
              invoice_no: invoiceNo,
              thai_weight_unit:
                raw.thai_weight_unit != null ? num(raw.thai_weight_unit) : null,
            });
          }
        }
      }

      const today = new Date().toISOString().slice(0, 10);
      if (txnType === 'SALE' || txnType === 'EXCHANGE') {
        if (paidAmount > 0) {
          await insertLedger(conn, {
            type: 'INCOME',
            category: 'GOLD_SALE',
            amount: paidAmount,
            description:
              txnType === 'EXCHANGE'
                ? `အလဲအလှယ်ပြေစာ ${invoiceNo} (${data.customer_name})`
                : `အရောင်းပြေစာ ${invoiceNo} (${data.customer_name})`,
            reference_no: invoiceNo,
            date: today,
          });
        }

        // Exchange refund when trade-in credit exceeds new item price
        if (txnType === 'EXCHANGE') {
          const saleSum = normalizedItems
            .filter((i) => i.line_role !== 'TRADE_IN')
            .reduce((s, i) => s + num(i.subtotal), 0);
          const tradeSum = normalizedItems
            .filter((i) => i.line_role === 'TRADE_IN')
            .reduce((s, i) => s + num(i.subtotal), 0);
          const refundAmount = Math.max(
            0,
            num(data.refund_amount) > 0 ? num(data.refund_amount) : tradeSum - saleSum
          );
          if (refundAmount > 0) {
            await insertLedger(conn, {
              type: 'EXPENSE',
              category: 'GOLD_PURCHASE',
              amount: refundAmount,
              description: `အလဲအလှယ် ငွေပြန်ပေး ${invoiceNo} (${data.customer_name})`,
              reference_no: invoiceNo,
              date: today,
            });
          }

          // Keep original sale voucher; stamp a note that it was exchanged
          const relatedInv =
            data.related_invoice_no != null && String(data.related_invoice_no).trim()
              ? String(data.related_invoice_no).trim()
              : (() => {
                  const m = String(data.notes || '').match(
                    /voucher\s+([A-Za-z0-9\-]+)/i
                  );
                  return m ? m[1] : '';
                })();
          if (relatedInv) {
            const stamp = `\n[လဲလှယ်ပြီး → ${invoiceNo}]`;
            await conn.query(
              `UPDATE transactions
               SET notes = CONCAT(COALESCE(notes, ''), :stamp)
               WHERE invoice_no = :inv
                 AND transaction_type IN ('SALE', 'EXCHANGE')
                 AND (notes IS NULL OR notes NOT LIKE :likeStamp)`,
              {
                inv: relatedInv,
                stamp,
                likeStamp: `%[လဲလှယ်ပြီး → ${invoiceNo}]%`,
              }
            );
          }
        }

        if (remainingAmount > 0 && customerId) {
          await conn.query(
            `UPDATE customers SET outstanding_balance = outstanding_balance + :amt WHERE id = :id`,
            { amt: remainingAmount, id: customerId }
          );
        }
      } else if (txnType === 'PURCHASE') {
        await insertLedger(conn, {
          type: 'EXPENSE',
          category: 'GOLD_PURCHASE',
          amount: paidAmount,
          description: `အဝယ်ဘောင်ချာ ${invoiceNo} (${data.customer_name} ထံမှ ရွှေဝယ်ယူငွေ)`,
          reference_no: invoiceNo,
          date: today,
        });
      }

      await conn.commit();
      const created = await this.getTransactionById(txnId);
      if (!created) throw new HttpError(500, 'Failed to load created transaction');
      return created;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async deleteTransaction(id: string) {
    const txnId = parseId(id);
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [txns] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM transactions WHERE id = :id`,
        { id: txnId }
      );
      if (!txns[0]) throw new HttpError(404, 'Transaction not found');
      const txn = txns[0];
      const invoiceNo = String(txn.invoice_no || '');
      const remaining = Number(txn.remaining_amount || 0);
      const customerId = txn.customer_id != null ? Number(txn.customer_id) : null;

      const [items] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM transaction_items WHERE transaction_id = :id`,
        { id: txnId }
      );

      // Restore sold / shop-out inventory lines
      for (const item of items) {
        if (!item.item_id) continue;
        if (txn.transaction_type === 'SALE' || txn.transaction_type === 'EXCHANGE') {
          await conn.query(
            `UPDATE inventory_items SET status = 'IN_STOCK' WHERE id = :id AND status = 'SOLD'`,
            { id: item.item_id }
          );
        }
        if (txn.transaction_type === 'SHOP_OUT') {
          await conn.query(
            `UPDATE inventory_items SET status = 'IN_STOCK' WHERE id = :id AND status = 'SHOP_OUT'`,
            { id: item.item_id }
          );
        }
      }

      if (invoiceNo) {
        await conn.query(`DELETE FROM financial_ledger WHERE reference_no = :ref`, {
          ref: invoiceNo,
        });
      }

      if (customerId && remaining > 0) {
        await conn.query(
          `UPDATE customers SET outstanding_balance = GREATEST(0, outstanding_balance - :amt) WHERE id = :id`,
          { amt: remaining, id: customerId }
        );
      }

      await conn.query(`DELETE FROM transaction_items WHERE transaction_id = :id`, { id: txnId });
      await conn.query(`DELETE FROM transactions WHERE id = :id`, { id: txnId });

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async insertPurchaseStock(
    conn: PoolConnection,
    opts: {
      item_name: string;
      category: string;
      weight: WeightKPY;
      net: WeightKPY;
      purity: string;
      item_type: string;
      gold_price_snapshot: number;
      invoice_no: string;
      thai_weight_unit?: number | null;
    }
  ) {
    let barcode = generateBarcode();
    for (let i = 0; i < 10; i++) {
      const [exists] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM inventory_items WHERE barcode = :code LIMIT 1`,
        { code: barcode }
      );
      if (!exists[0]) break;
      barcode = generateBarcode();
    }
    const prices = await this.listPrices();
    const pure16 = prices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 5750000;
    const thaiUnit =
      opts.thai_weight_unit != null && Number(opts.thai_weight_unit) > 0
        ? num(opts.thai_weight_unit)
        : null;
    const sellEst = estimateSellingPrice({
      purity: opts.purity,
      itemType: opts.item_type,
      netWeight: opts.net,
      thaiWeightUnit: thaiUnit,
      craftsmanshipFee: 0,
      pricePerKyat16Pe: pure16,
      specificSellPrice: this.getLivePriceForPurity(prices, opts.purity),
      thaiRatePerKyat: this.getLivePriceForPurity(prices, 'THAI_GOLD'),
    });
    await conn.query(
      `INSERT INTO inventory_items (
        barcode, category, name, name_mm,
        weight_kyat, weight_pae, weight_yway, deduction_pae, deduction_yway,
        net_weight_kyat, net_weight_pae, net_weight_yway,
        purity, item_type, thai_weight_unit, craftsmanship_fee, selling_price_estimated, status
      ) VALUES (
        :barcode, :category, :name, :name_mm,
        :weight_kyat, :weight_pae, :weight_yway, 0, 0,
        :net_weight_kyat, :net_weight_pae, :net_weight_yway,
        :purity, :item_type, :thai_weight_unit, 0, :selling_price_estimated, 'IN_STOCK'
      )`,
      {
        barcode,
        category: opts.category,
        name: `${opts.item_name} (${opts.invoice_no})`,
        name_mm: `${opts.item_name} (${opts.invoice_no})`,
        weight_kyat: opts.weight.kyat,
        weight_pae: opts.weight.pae,
        weight_yway: opts.weight.yway,
        net_weight_kyat: opts.net.kyat,
        net_weight_pae: opts.net.pae,
        net_weight_yway: opts.net.yway,
        purity: opts.purity,
        item_type: opts.item_type,
        thai_weight_unit: thaiUnit,
        selling_price_estimated: sellEst,
      }
    );
  },

  async listOrders() {
    const [rows] = await getPool().query<RowDataPacket[]>(`SELECT * FROM orders ORDER BY id DESC`);
    return rows.map(mapOrder);
  },

  async addOrder(data: Record<string, unknown>) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const customerId = parseOptionalId(data.customer_id);
      const tw = (data.target_weight as Record<string, number>) || {};
      const [result] = await conn.query<ResultSetHeader>(
        `INSERT INTO orders (
          order_no, customer_id, customer_name, customer_phone, item_type, description, purity,
          target_weight_kyat, target_weight_pae, target_weight_yway, craftsmanship_fee,
          deposit_amount, estimated_total_price, remaining_balance, order_date, due_date, status, gold_rate_snapshot
        ) VALUES (
          :order_no, :customer_id, :customer_name, :customer_phone, :item_type, :description, :purity,
          :target_weight_kyat, :target_weight_pae, :target_weight_yway, :craftsmanship_fee,
          :deposit_amount, :estimated_total_price, :remaining_balance, :order_date, :due_date, :status, :gold_rate_snapshot
        )`,
        {
          order_no: data.order_no,
          customer_id: customerId,
          customer_name: data.customer_name,
          customer_phone: data.customer_phone,
          item_type: data.item_type,
          description: data.description,
          purity: data.purity,
          target_weight_kyat: num(tw.kyat),
          target_weight_pae: num(tw.pae),
          target_weight_yway: num(tw.yway),
          craftsmanship_fee: num(data.craftsmanship_fee),
          deposit_amount: num(data.deposit_amount),
          estimated_total_price: num(data.estimated_total_price),
          remaining_balance: num(data.remaining_balance),
          order_date: data.order_date,
          due_date: data.due_date,
          status: data.status ?? 'PENDING',
          gold_rate_snapshot: num(data.gold_rate_snapshot),
        } as any
      );

      const orderId = result.insertId;
      const today = new Date().toISOString().slice(0, 10);
      if (num(data.deposit_amount) > 0) {
        await insertLedger(conn, {
          type: 'INCOME',
          category: 'CUSTOM_ORDER',
          amount: num(data.deposit_amount),
          description: `အော်ဒါစရန်ငွေ ${data.order_no} (${data.customer_name})`,
          reference_no: String(data.order_no),
          date: today,
        });
      }

      if (num(data.remaining_balance) > 0 && customerId) {
        await conn.query(
          `UPDATE customers SET outstanding_balance = outstanding_balance + :amt WHERE id = :id`,
          { amt: num(data.remaining_balance), id: customerId }
        );
      }

      await conn.commit();
      const [rows] = await pool.query<RowDataPacket[]>(`SELECT * FROM orders WHERE id = :id`, {
        id: orderId,
      });
      return mapOrder(rows[0]);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async updateOrder(id: string, data: Record<string, unknown>) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const orderId = parseId(id);
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM orders WHERE id = :id FOR UPDATE`,
        { id: orderId }
      );
      if (!rows[0]) throw new HttpError(404, 'Order not found');
      if (['COMPLETED', 'CANCELLED'].includes(String(rows[0].status))) {
        throw new HttpError(400, 'Cannot edit completed/cancelled order');
      }

      const [openJobs] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM goldsmith_jobs
         WHERE order_id = :id AND status IN ('SENT', 'RETURNED') LIMIT 1`,
        { id: orderId }
      );
      if (openJobs[0]) {
        throw new HttpError(400, 'Cannot edit order while goldsmith job is active');
      }

      const tw = (data.target_weight as Record<string, number>) || {};
      const customerId =
        data.customer_id !== undefined
          ? parseOptionalId(data.customer_id)
          : rows[0].customer_id;
      const newRemaining = num(
        data.remaining_balance !== undefined
          ? data.remaining_balance
          : rows[0].remaining_balance
      );
      const oldRemaining = num(rows[0].remaining_balance);
      const deltaRemaining = newRemaining - oldRemaining;

      await conn.query(
        `UPDATE orders SET
          customer_id = :customer_id,
          customer_name = :customer_name,
          customer_phone = :customer_phone,
          item_type = :item_type,
          description = :description,
          purity = :purity,
          target_weight_kyat = :target_weight_kyat,
          target_weight_pae = :target_weight_pae,
          target_weight_yway = :target_weight_yway,
          craftsmanship_fee = :craftsmanship_fee,
          deposit_amount = :deposit_amount,
          estimated_total_price = :estimated_total_price,
          remaining_balance = :remaining_balance,
          due_date = :due_date,
          gold_rate_snapshot = :gold_rate_snapshot
         WHERE id = :id`,
        {
          id: orderId,
          customer_id: customerId,
          customer_name: data.customer_name ?? rows[0].customer_name,
          customer_phone: data.customer_phone ?? rows[0].customer_phone,
          item_type: data.item_type ?? rows[0].item_type,
          description: data.description ?? rows[0].description,
          purity: data.purity ?? rows[0].purity,
          target_weight_kyat:
            data.target_weight != null ? num(tw.kyat) : num(rows[0].target_weight_kyat),
          target_weight_pae:
            data.target_weight != null ? num(tw.pae) : num(rows[0].target_weight_pae),
          target_weight_yway:
            data.target_weight != null ? num(tw.yway) : num(rows[0].target_weight_yway),
          craftsmanship_fee:
            data.craftsmanship_fee != null
              ? num(data.craftsmanship_fee)
              : num(rows[0].craftsmanship_fee),
          deposit_amount:
            data.deposit_amount != null ? num(data.deposit_amount) : num(rows[0].deposit_amount),
          estimated_total_price:
            data.estimated_total_price != null
              ? num(data.estimated_total_price)
              : num(rows[0].estimated_total_price),
          remaining_balance: newRemaining,
          due_date: data.due_date != null ? String(data.due_date).slice(0, 10) : rows[0].due_date,
          gold_rate_snapshot:
            data.gold_rate_snapshot != null
              ? num(data.gold_rate_snapshot)
              : num(rows[0].gold_rate_snapshot),
        }
      );

      if (deltaRemaining !== 0 && rows[0].customer_id) {
        await conn.query(
          `UPDATE customers
           SET outstanding_balance = GREATEST(0, outstanding_balance + :amt)
           WHERE id = :id`,
          { amt: deltaRemaining, id: rows[0].customer_id }
        );
      }

      await conn.commit();
      const [updated] = await pool.query<RowDataPacket[]>(`SELECT * FROM orders WHERE id = :id`, {
        id: orderId,
      });
      return mapOrder(updated[0]);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async updateOrderStatus(
    id: string,
    status: string,
    remainingPaid?: number,
    opts?: { via_sale?: boolean }
  ) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const orderId = parseId(id);
      const [rows] = await conn.query<RowDataPacket[]>(`SELECT * FROM orders WHERE id = :id FOR UPDATE`, {
        id: orderId,
      });
      if (!rows[0]) throw new HttpError(404, 'Order not found');

      const viaSale = Boolean(opts?.via_sale);
      if (viaSale && status === 'COMPLETED') {
        await conn.query(
          `UPDATE orders SET status = 'COMPLETED', remaining_balance = 0 WHERE id = :id`,
          { id: orderId }
        );
        if (rows[0].customer_id && num(rows[0].remaining_balance) > 0) {
          await conn.query(
            `UPDATE customers
             SET outstanding_balance = GREATEST(0, outstanding_balance - :amt)
             WHERE id = :id`,
            { amt: num(rows[0].remaining_balance), id: rows[0].customer_id }
          );
        }
        await conn.commit();
        const [updated] = await pool.query<RowDataPacket[]>(`SELECT * FROM orders WHERE id = :id`, {
          id: orderId,
        });
        return mapOrder(updated[0]);
      }

      if (status === 'CANCELLED') {
        if (String(rows[0].status) === 'COMPLETED') {
          throw new HttpError(400, 'Cannot cancel completed order');
        }
        // Reverse active SENT goldsmith job back to source
        const [sentJobs] = await conn.query<RowDataPacket[]>(
          `SELECT * FROM goldsmith_jobs
           WHERE order_id = :id AND status = 'SENT' FOR UPDATE`,
          { id: orderId }
        );
        for (const job of sentJobs) {
          await this.reverseGoldsmithJobOnConn(conn, job);
        }
        const [returnedJobs] = await conn.query<RowDataPacket[]>(
          `SELECT id FROM goldsmith_jobs
           WHERE order_id = :id AND status = 'RETURNED' LIMIT 1`,
          { id: orderId }
        );
        if (returnedJobs[0]) {
          throw new HttpError(
            400,
            'Order has returned goldsmith work — complete handoff or cancel job first'
          );
        }

        await conn.query(`UPDATE orders SET status = 'CANCELLED' WHERE id = :id`, {
          id: orderId,
        });
        if (rows[0].customer_id && num(rows[0].remaining_balance) > 0) {
          await conn.query(
            `UPDATE customers
             SET outstanding_balance = GREATEST(0, outstanding_balance - :amt)
             WHERE id = :id`,
            { amt: num(rows[0].remaining_balance), id: rows[0].customer_id }
          );
        }
        await conn.commit();
        const [updated] = await pool.query<RowDataPacket[]>(`SELECT * FROM orders WHERE id = :id`, {
          id: orderId,
        });
        return mapOrder(updated[0]);
      }

      const paid = num(remainingPaid);
      const newBalance = paid > 0 ? Math.max(0, num(rows[0].remaining_balance) - paid) : num(rows[0].remaining_balance);

      await conn.query(
        `UPDATE orders SET status = :status, remaining_balance = :balance WHERE id = :id`,
        { status, balance: newBalance, id: orderId }
      );

      if (paid > 0) {
        await insertLedger(conn, {
          type: 'INCOME',
          category: 'CUSTOM_ORDER',
          amount: paid,
          description: `အော်ဒါလက်ကျန်ငွေ ပေးချေမှု (ID: ${id})`,
          date: new Date().toISOString().slice(0, 10),
        });

        if (rows[0].customer_id) {
          await conn.query(
            `UPDATE customers
             SET outstanding_balance = GREATEST(0, outstanding_balance - :amt)
             WHERE id = :id`,
            { amt: paid, id: rows[0].customer_id }
          );
        }
      }

      await conn.commit();
      const [updated] = await pool.query<RowDataPacket[]>(`SELECT * FROM orders WHERE id = :id`, {
        id: orderId,
      });
      return mapOrder(updated[0]);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  /** Undo a SENT goldsmith job inside an open transaction (delete + restore source). */
  async reverseGoldsmithJobOnConn(conn: PoolConnection, job: RowDataPacket) {
    const sourceType = String(job.source_type);
    if (sourceType === 'INVENTORY' && job.inventory_item_id) {
      await conn.query(`UPDATE inventory_items SET status = 'IN_STOCK' WHERE id = :id`, {
        id: job.inventory_item_id,
      });
    } else if (sourceType === 'ORDER' && job.order_id) {
      await conn.query(
        `UPDATE orders SET status = 'PENDING' WHERE id = :id AND status = 'IN_PRODUCTION'`,
        { id: job.order_id }
      );
    }
    // OLD_GOLD: deleting job restores available grams via SUM(source_grams)
    await conn.query(`DELETE FROM goldsmith_jobs WHERE id = :id AND status = 'SENT'`, {
      id: job.id,
    });
  },

  async cancelGoldsmithJob(id: string) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const jobId = parseId(id);
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM goldsmith_jobs WHERE id = :id FOR UPDATE`,
        { id: jobId }
      );
      if (!rows[0]) throw new HttpError(404, 'Goldsmith job not found');
      if (String(rows[0].status) !== 'SENT') {
        throw new HttpError(400, 'Only SENT jobs can be cancelled');
      }
      await this.reverseGoldsmithJobOnConn(conn, rows[0]);
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async listGoldsmithJobs() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT j.*,
              o.order_no AS order_no,
              o.customer_name AS customer_name,
              i.barcode AS inventory_barcode
       FROM goldsmith_jobs j
       LEFT JOIN orders o ON o.id = j.order_id
       LEFT JOIN inventory_items i ON i.id = j.inventory_item_id
       ORDER BY j.id DESC`
    );
    return rows.map(mapGoldsmithJob);
  },

  async getGoldsmithJob(id: string) {
    const jobId = parseId(id);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT j.*,
              o.order_no AS order_no,
              o.customer_name AS customer_name,
              i.barcode AS inventory_barcode
       FROM goldsmith_jobs j
       LEFT JOIN orders o ON o.id = j.order_id
       LEFT JOIN inventory_items i ON i.id = j.inventory_item_id
       WHERE j.id = :id`,
      { id: jobId }
    );
    if (!rows[0]) throw new HttpError(404, 'Goldsmith job not found');
    return mapGoldsmithJob(rows[0]);
  },

  async oldGoldAvailableGrams(purity?: string, category?: string) {
    const settings = await this.getShopSettings();
    const kyatToGrams = Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
    const txns = await this.listTransactions();

    const getCategoryKey = (pur?: string, itemType?: string): 'THAI_GOLD' | 'PAE_16' | 'PAE_15' | 'PAE_14' => {
      const combined = `${String(pur || '')} ${String(itemType || '')}`.toUpperCase();
      if (combined.includes('THAI') || combined.includes('ထိုင်း')) return 'THAI_GOLD';
      if (
        combined.includes('MEELIN') ||
        combined.includes('မီးလင်း') ||
        combined.includes('အခေါက်') ||
        combined.includes('K24') ||
        combined.includes('24K') ||
        combined.includes('၂၄K') ||
        combined.includes('16') ||
        combined.includes('၁၆') ||
        combined.includes('PAE_16')
      ) {
        return 'PAE_16';
      }
      if (
        combined.includes('15') ||
        combined.includes('၁၅') ||
        combined.includes('PE15') ||
        combined.includes('PAE_15')
      ) {
        return 'PAE_15';
      }
      return 'PAE_14';
    };

    const targetCategory = category && ['THAI_GOLD', 'PAE_16', 'PAE_15', 'PAE_14'].includes(String(category).toUpperCase())
      ? (String(category).toUpperCase() as 'THAI_GOLD' | 'PAE_16' | 'PAE_15' | 'PAE_14')
      : null;

    let inbound = 0;
    // 0. Manual Inflows (old_gold_inflows)
    const [manualInflowRows] = await getPool().query<RowDataPacket[]>(
      `SELECT COALESCE(SUM(grams), 0) AS manual_in
       FROM old_gold_inflows
       WHERE (:targetCategory IS NULL OR gold_category = :targetCategory)
         AND (:purity IS NULL OR purity = :purity)`,
      { targetCategory: targetCategory || null, purity: purity || null }
    );
    inbound += num(manualInflowRows[0]?.manual_in);

    // 1. Transactions: PURCHASE, SHOP_OUT, OTHER_IN
    for (const t of txns) {
      if (
        t.transaction_type !== 'PURCHASE' &&
        t.transaction_type !== 'SHOP_OUT' &&
        t.transaction_type !== 'OTHER_IN'
      )
        continue;
      for (const item of t.items) {
        const itemCat = getCategoryKey(item.purity, item.item_type || item.category);
        if (targetCategory) {
          if (itemCat !== targetCategory) continue;
        } else if (purity && String(item.purity) !== String(purity)) {
          continue;
        }
        const unit = Number(item.thai_weight_unit || 0);
        if ((itemCat === 'THAI_GOLD' || t.transaction_type === 'OTHER_IN') && unit > 0) {
          inbound += unit;
        } else {
          inbound += kpyToGrams(item.net_weight || { kyat: 0, pae: 0, yway: 0 }, kyatToGrams);
        }
      }
    }

    // 2. Confiscated Pawns
    const [confiscatedPawns] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM pawn_records WHERE status = 'CONFISCATED'`
    );
    for (const p of confiscatedPawns) {
      const pawnCat = getCategoryKey(p.purity, p.item_type || p.gold_kind || p.item_name);
      if (targetCategory) {
        if (pawnCat !== targetCategory) continue;
      } else if (purity && String(p.purity) !== String(purity)) {
        continue;
      }
      const unit = Number(p.weight_grams || 0);
      if (pawnCat === 'THAI_GOLD' && unit > 0) {
        inbound += unit;
      } else {
        const kpy = { kyat: Number(p.weight_kyat || 0), pae: Number(p.weight_pae || 0), yway: Number(p.weight_yway || 0) };
        const g = kpyToGrams(kpy, kyatToGrams);
        inbound += g > 0 ? g : Number(p.weight_grams || 0);
      }
    }

    // 3. Used in Goldsmith jobs (OLD_GOLD melts + ORDER jobs that consume old-gold grams)
    const [usedRows] = await getPool().query<RowDataPacket[]>(
      `SELECT COALESCE(SUM(source_grams), 0) AS used
       FROM goldsmith_jobs
       WHERE (
           source_type = 'OLD_GOLD'
           OR (source_type = 'ORDER' AND COALESCE(source_grams, 0) > 0)
         )
         AND (
           (:targetCategory IS NOT NULL AND (source_category = :targetCategory OR source_purity = :purity))
           OR (:targetCategory IS NULL AND (:purity IS NULL OR source_purity = :purity))
         )`,
      {
        targetCategory: targetCategory || null,
        purity: purity || null,
      }
    );
    const used = num(usedRows[0]?.used);

    // 4. Returned to Merchants
    const [retRows] = await getPool().query<RowDataPacket[]>(
      `SELECT COALESCE(SUM(grams), 0) AS returned
       FROM old_gold_merchant_returns
       WHERE (:targetCategory IS NULL OR gold_category = :targetCategory)`,
      {
        targetCategory: targetCategory || null,
      }
    );
    const returned = num(retRows[0]?.returned);

    // 5. Transferred to Shop Stock (ဆိုင်သွင်း)
    const [transRows] = await getPool().query<RowDataPacket[]>(
      `SELECT COALESCE(SUM(grams), 0) AS transferred
       FROM old_gold_shop_transfers
       WHERE (:targetCategory IS NULL OR gold_category = :targetCategory)`,
      {
        targetCategory: targetCategory || null,
      }
    );
    const transferred = num(transRows[0]?.transferred);

    // 6. Melted (အရည်ကျို)
    const [meltRows] = await getPool().query<RowDataPacket[]>(
      `SELECT COALESCE(SUM(grams), 0) AS melted
       FROM old_gold_melts
       WHERE (:targetCategory IS NULL OR gold_category = :targetCategory)`,
      {
        targetCategory: targetCategory || null,
      }
    );
    const melted = num(meltRows[0]?.melted);

    // 7. Other outflows (အခြားအထွက်)
    const [otherRows] = await getPool().query<RowDataPacket[]>(
      `SELECT COALESCE(SUM(grams), 0) AS other_out
       FROM old_gold_other_outflows
       WHERE (:targetCategory IS NULL OR gold_category = :targetCategory)`,
      {
        targetCategory: targetCategory || null,
      }
    );
    const otherOut = num(otherRows[0]?.other_out);

    return Math.max(
      0,
      Number((inbound - used - returned - transferred - melted - otherOut).toFixed(3))
    );
  },

  async listOldGoldInflows() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM old_gold_inflows ORDER BY inflow_date DESC, created_at DESC`
    );
    return rows.map((r) => ({
      id: String(r.id),
      inflow_no: String(r.inflow_no),
      inflow_date: String(r.inflow_date).slice(0, 10),
      gold_origin: String(r.gold_origin),
      gold_category: String(r.gold_category),
      purity: String(r.purity),
      purity_name: r.purity_name ? String(r.purity_name) : '',
      grams: num(r.grams),
      weight: {
        kyat: num(r.weight_kyat),
        pae: num(r.weight_pae),
        yway: num(r.weight_yway),
      },
      description: String(r.description || ''),
      customer_name: r.customer_name ? String(r.customer_name) : '',
      customer_phone: r.customer_phone ? String(r.customer_phone) : '',
      amount: num(r.amount),
      currency: String(r.currency || 'MMK'),
      notes: r.notes ? String(r.notes) : '',
      created_by: r.created_by ? String(r.created_by) : '',
      created_at: String(r.created_at),
      updated_at: r.updated_at ? String(r.updated_at) : '',
    }));
  },

  async createOldGoldInflow(data: Record<string, unknown>) {
    const description = String(data.description || '').trim();
    if (!description) throw new HttpError(400, 'အကြောင်းအရာ (description) ထည့်သွင်းရန် လိုအပ်ပါသည်');

    const grams = num(data.grams);
    if (grams <= 0) throw new HttpError(400, 'အလေးချိန် (grams) သည် ၀ ထက် ကြီးရပါမည်');

    const inflowDate = String(data.inflow_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const goldOrigin = String(data.gold_origin || 'MYANMAR_GOLD');
    const purity = String(data.purity || (goldOrigin === 'THAI_GOLD' ? 'THAI_GOLD' : 'MEELIN'));
    const purityName = data.purity_name ? String(data.purity_name).trim() : null;

    const getCatKey = (pur?: string, origin?: string): 'THAI_GOLD' | 'PAE_16' | 'PAE_15' | 'PAE_14' => {
      const combined = `${String(pur || '')} ${String(origin || '')}`.toUpperCase();
      if (combined.includes('THAI') || combined.includes('ထိုင်း')) return 'THAI_GOLD';
      if (
        combined.includes('MEELIN') ||
        combined.includes('မီးလင်း') ||
        combined.includes('အခေါက်') ||
        combined.includes('K24') ||
        combined.includes('24K') ||
        combined.includes('၂၄K') ||
        combined.includes('16') ||
        combined.includes('၁၆') ||
        combined.includes('PAE_16')
      ) {
        return 'PAE_16';
      }
      if (
        combined.includes('15') ||
        combined.includes('၁၅') ||
        combined.includes('PE15') ||
        combined.includes('PAE_15')
      ) {
        return 'PAE_15';
      }
      return 'PAE_14';
    };

    let goldCategory = String(data.gold_category || '').toUpperCase();
    if (!['THAI_GOLD', 'PAE_16', 'PAE_15', 'PAE_14'].includes(goldCategory)) {
      goldCategory = getCatKey(purity, goldOrigin);
    }

    const settings = await this.getShopSettings();
    const kyatToGrams = Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
    const kpy = gramsToKpy(grams, kyatToGrams);

    const dateStr = inflowDate.replace(/-/g, '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    const inflowNo = String(data.inflow_no || `OGI-${dateStr}-${rand}`);

    const customerName = data.customer_name ? String(data.customer_name).trim() : null;
    const customerPhone = data.customer_phone ? String(data.customer_phone).trim() : null;
    const amount = num(data.amount);
    const currency = String(data.currency || (goldOrigin === 'THAI_GOLD' ? 'THB' : 'MMK'));
    const notes = data.notes ? String(data.notes).trim() : null;
    const createdBy = data.created_by ? String(data.created_by).trim() : null;

    const [res] = await getPool().query<ResultSetHeader>(
      `INSERT INTO old_gold_inflows (
        inflow_no, inflow_date, gold_origin, gold_category, purity, purity_name,
        grams, weight_kyat, weight_pae, weight_yway, description,
        customer_name, customer_phone, amount, currency, notes, created_by
      ) VALUES (
        :inflow_no, :inflow_date, :gold_origin, :gold_category, :purity, :purity_name,
        :grams, :weight_kyat, :weight_pae, :weight_yway, :description,
        :customer_name, :customer_phone, :amount, :currency, :notes, :created_by
      )`,
      {
        inflow_no: inflowNo,
        inflow_date: inflowDate,
        gold_origin: goldOrigin,
        gold_category: goldCategory,
        purity,
        purity_name: purityName,
        grams,
        weight_kyat: kpy.kyat,
        weight_pae: kpy.pae,
        weight_yway: kpy.yway,
        description,
        customer_name: customerName,
        customer_phone: customerPhone,
        amount,
        currency,
        notes,
        created_by: createdBy,
      }
    );

    return {
      id: String(res.insertId),
      inflow_no: inflowNo,
      inflow_date: inflowDate,
      gold_origin: goldOrigin,
      gold_category: goldCategory,
      purity,
      purity_name: purityName || '',
      grams,
      weight: kpy,
      description,
      customer_name: customerName || '',
      customer_phone: customerPhone || '',
      amount,
      currency,
      notes: notes || '',
      created_by: createdBy || '',
    };
  },

  async updateOldGoldInflow(id: string | number, data: Record<string, unknown>) {
    const numId = Number(id);
    if (!numId) throw new HttpError(400, 'Invalid id');

    const [existing] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM old_gold_inflows WHERE id = :id`,
      { id: numId }
    );
    if (!existing.length) throw new HttpError(404, 'Record not found');

    const description = String(data.description || existing[0].description).trim();
    if (!description) throw new HttpError(400, 'အကြောင်းအရာ (description) ထည့်သွင်းရန် လိုအပ်ပါသည်');

    const grams = num(data.grams !== undefined ? data.grams : existing[0].grams);
    if (grams <= 0) throw new HttpError(400, 'အလေးချိန် (grams) သည် ၀ ထက် ကြီးရပါမည်');

    const inflowDate = String(data.inflow_date || existing[0].inflow_date).slice(0, 10);
    const goldOrigin = String(data.gold_origin || existing[0].gold_origin);
    const purity = String(data.purity || existing[0].purity);
    const purityName = data.purity_name !== undefined ? (data.purity_name ? String(data.purity_name).trim() : null) : existing[0].purity_name;

    const getCatKey = (pur?: string, origin?: string): 'THAI_GOLD' | 'PAE_16' | 'PAE_15' | 'PAE_14' => {
      const combined = `${String(pur || '')} ${String(origin || '')}`.toUpperCase();
      if (combined.includes('THAI') || combined.includes('ထိုင်း')) return 'THAI_GOLD';
      if (
        combined.includes('MEELIN') ||
        combined.includes('မီးလင်း') ||
        combined.includes('အခေါက်') ||
        combined.includes('K24') ||
        combined.includes('24K') ||
        combined.includes('၂၄K') ||
        combined.includes('16') ||
        combined.includes('၁၆') ||
        combined.includes('PAE_16')
      ) {
        return 'PAE_16';
      }
      if (
        combined.includes('15') ||
        combined.includes('၁၅') ||
        combined.includes('PE15') ||
        combined.includes('PAE_15')
      ) {
        return 'PAE_15';
      }
      return 'PAE_14';
    };

    let goldCategory = String(data.gold_category || existing[0].gold_category).toUpperCase();
    if (!['THAI_GOLD', 'PAE_16', 'PAE_15', 'PAE_14'].includes(goldCategory)) {
      goldCategory = getCatKey(purity, goldOrigin);
    }

    const settings = await this.getShopSettings();
    const kyatToGrams = Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
    const kpy = gramsToKpy(grams, kyatToGrams);

    const customerName = data.customer_name !== undefined ? (data.customer_name ? String(data.customer_name).trim() : null) : existing[0].customer_name;
    const customerPhone = data.customer_phone !== undefined ? (data.customer_phone ? String(data.customer_phone).trim() : null) : existing[0].customer_phone;
    const amount = data.amount !== undefined ? num(data.amount) : num(existing[0].amount);
    const currency = String(data.currency || existing[0].currency || 'MMK');
    const notes = data.notes !== undefined ? (data.notes ? String(data.notes).trim() : null) : existing[0].notes;

    await getPool().query(
      `UPDATE old_gold_inflows SET
        inflow_date = :inflow_date,
        gold_origin = :gold_origin,
        gold_category = :gold_category,
        purity = :purity,
        purity_name = :purity_name,
        grams = :grams,
        weight_kyat = :weight_kyat,
        weight_pae = :weight_pae,
        weight_yway = :weight_yway,
        description = :description,
        customer_name = :customer_name,
        customer_phone = :customer_phone,
        amount = :amount,
        currency = :currency,
        notes = :notes
      WHERE id = :id`,
      {
        id: numId,
        inflow_date: inflowDate,
        gold_origin: goldOrigin,
        gold_category: goldCategory,
        purity,
        purity_name: purityName,
        grams,
        weight_kyat: kpy.kyat,
        weight_pae: kpy.pae,
        weight_yway: kpy.yway,
        description,
        customer_name: customerName,
        customer_phone: customerPhone,
        amount,
        currency,
        notes,
      }
    );

    return { success: true };
  },

  async deleteOldGoldInflow(id: string | number) {
    const numId = Number(id);
    if (!numId) throw new HttpError(400, 'Invalid id');

    await getPool().query(`DELETE FROM old_gold_inflows WHERE id = :id`, { id: numId });
    return { success: true };
  },

  async listMerchantReturns() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM old_gold_merchant_returns ORDER BY return_date DESC, created_at DESC`
    );
    return rows.map((r) => ({
      id: String(r.id),
      return_no: String(r.return_no),
      merchant_name: String(r.merchant_name),
      merchant_phone: r.merchant_phone ? String(r.merchant_phone) : '',
      description: r.description ? String(r.description) : '',
      return_date: String(r.return_date).slice(0, 10),
      gold_category: String(r.gold_category),
      purity: String(r.purity),
      grams: num(r.grams),
      weight: {
        kyat: num(r.weight_kyat),
        pae: num(r.weight_pae),
        yway: num(r.weight_yway),
      },
      notes: r.notes ? String(r.notes) : '',
      created_at: String(r.created_at),
    }));
  },

  async createMerchantReturn(data: Record<string, unknown>) {
    const merchantName = String(data.merchant_name || '').trim();
    if (!merchantName) throw new HttpError(400, 'merchant_name is required');

    const returnDate = String(data.return_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const goldCategory = String(data.gold_category || 'PAE_16').toUpperCase();
    if (!['THAI_GOLD', 'PAE_16', 'PAE_15', 'PAE_14'].includes(goldCategory)) {
      throw new HttpError(400, 'Invalid gold_category');
    }

    const grams = num(data.grams);
    if (grams <= 0) throw new HttpError(400, 'grams must be greater than 0');

    // Check available balance for this gold category
    const available = await this.oldGoldAvailableGrams(undefined, goldCategory);
    if (grams > available + 0.001) {
      throw new HttpError(
        400,
        `လက်ကျန်မလုံလောက်ပါ - ရွေးချယ်ထားသော အမျိုးအစားတွင် ${available}g သာရှိပါသည် (တောင်းဆိုထားမှု: ${grams}g)`
      );
    }

    const settings = await this.getShopSettings();
    const kyatToGrams = Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
    const kpy = gramsToKpy(grams, kyatToGrams);

    const dateStr = returnDate.replace(/-/g, '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    const returnNo = `MR-${dateStr}-${rand}`;

    const purity = String(
      data.purity ||
        (goldCategory === 'THAI_GOLD'
          ? 'THAI_GOLD'
          : goldCategory === 'PAE_16'
          ? 'MEELIN'
          : goldCategory === 'PAE_15'
          ? 'PE15A'
          : 'PE14A')
    );
    const merchantPhone = data.merchant_phone ? String(data.merchant_phone).trim() : null;
    const description = data.description ? String(data.description).trim() : null;
    const notes = data.notes ? String(data.notes).trim() : null;

    const [res] = await getPool().query<ResultSetHeader>(
      `INSERT INTO old_gold_merchant_returns (
        return_no, merchant_name, merchant_phone, description, return_date, gold_category,
        purity, grams, weight_kyat, weight_pae, weight_yway, notes
      ) VALUES (
        :return_no, :merchant_name, :merchant_phone, :description, :return_date, :gold_category,
        :purity, :grams, :weight_kyat, :weight_pae, :weight_yway, :notes
      )`,
      {
        return_no: returnNo,
        merchant_name: merchantName,
        merchant_phone: merchantPhone,
        description,
        return_date: returnDate,
        gold_category: goldCategory,
        purity,
        grams,
        weight_kyat: kpy.kyat,
        weight_pae: kpy.pae,
        weight_yway: kpy.yway,
        notes,
      }
    );

    return {
      id: String(res.insertId),
      return_no: returnNo,
      merchant_name: merchantName,
      merchant_phone: merchantPhone || '',
      description: description || '',
      return_date: returnDate,
      gold_category: goldCategory,
      purity,
      grams,
      weight: kpy,
      notes: notes || '',
      created_at: new Date().toISOString(),
    };
  },

  async deleteMerchantReturn(id: string) {
    const numId = parseOptionalId(id);
    if (!numId) throw new HttpError(400, 'Invalid id');
    await getPool().query(`DELETE FROM old_gold_merchant_returns WHERE id = :id`, { id: numId });
    return { success: true };
  },

  async updateMerchantReturn(id: string, data: Record<string, unknown>) {
    const numId = parseOptionalId(id);
    if (!numId) throw new HttpError(400, 'Invalid id');

    const [existingRows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM old_gold_merchant_returns WHERE id = :id`,
      { id: numId }
    );
    if (!existingRows.length) throw new HttpError(404, 'Record not found');
    const existing = existingRows[0];

    const merchantName = data.merchant_name !== undefined ? String(data.merchant_name).trim() : existing.merchant_name;
    const description = data.description !== undefined ? String(data.description).trim() : existing.description;
    const notes = data.notes !== undefined ? String(data.notes).trim() : existing.notes;
    const returnDate = data.return_date !== undefined ? String(data.return_date).slice(0, 10) : String(existing.return_date).slice(0, 10);
    const goldCategory = data.gold_category !== undefined ? String(data.gold_category).toUpperCase() : existing.gold_category;

    let grams = num(existing.grams);
    let kpy = { kyat: num(existing.weight_kyat), pae: num(existing.weight_pae), yway: num(existing.weight_yway) };

    if (data.grams !== undefined) {
      grams = num(data.grams);
      if (grams <= 0) throw new HttpError(400, 'grams must be greater than 0');
      const available = await this.oldGoldAvailableGrams(undefined, goldCategory);
      const effectiveAvailable = available + num(existing.grams);
      if (grams > effectiveAvailable + 0.001) {
        throw new HttpError(400, `လက်ကျန်မလုံလောက်ပါ - အများဆုံး ${effectiveAvailable.toFixed(3)}g သာရှိပါသည်`);
      }
      const settings = await this.getShopSettings();
      const kyatToGrams = Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
      kpy = gramsToKpy(grams, kyatToGrams);
    }

    await getPool().query(
      `UPDATE old_gold_merchant_returns SET
        merchant_name = :merchant_name,
        merchant_phone = :merchant_phone,
        description = :description,
        return_date = :return_date,
        gold_category = :gold_category,
        grams = :grams,
        weight_kyat = :weight_kyat,
        weight_pae = :weight_pae,
        weight_yway = :weight_yway,
        notes = :notes
      WHERE id = :id`,
      {
        id: numId,
        merchant_name: merchantName,
        merchant_phone: data.merchant_phone !== undefined ? String(data.merchant_phone).trim() : existing.merchant_phone,
        description: description || null,
        return_date: returnDate,
        gold_category: goldCategory,
        grams,
        weight_kyat: kpy.kyat,
        weight_pae: kpy.pae,
        weight_yway: kpy.yway,
        notes: notes || null,
      }
    );

    return {
      id: String(numId),
      return_no: existing.return_no,
      merchant_name: merchantName,
      merchant_phone: data.merchant_phone !== undefined ? String(data.merchant_phone).trim() : existing.merchant_phone || '',
      description: description || '',
      return_date: returnDate,
      gold_category: goldCategory,
      purity: existing.purity,
      grams,
      weight: kpy,
      notes: notes || '',
      created_at: String(existing.created_at),
    };
  },

  async listShopTransfers() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM old_gold_shop_transfers ORDER BY transfer_date DESC, created_at DESC`
    );
    return rows.map((r) => ({
      id: String(r.id),
      transfer_no: String(r.transfer_no),
      item_name: String(r.item_name),
      description: r.description ? String(r.description) : '',
      transfer_date: String(r.transfer_date).slice(0, 10),
      gold_category: String(r.gold_category),
      purity: String(r.purity),
      grams: num(r.grams),
      weight: {
        kyat: num(r.weight_kyat),
        pae: num(r.weight_pae),
        yway: num(r.weight_yway),
      },
      notes: r.notes ? String(r.notes) : '',
      created_at: String(r.created_at),
    }));
  },

  async createShopTransfer(data: Record<string, unknown>) {
    const itemName = String(data.item_name || '').trim();
    if (!itemName) throw new HttpError(400, 'item_name is required');

    const transferDate = String(data.transfer_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const goldCategory = String(data.gold_category || 'PAE_16').toUpperCase();
    if (!['THAI_GOLD', 'PAE_16', 'PAE_15', 'PAE_14'].includes(goldCategory)) {
      throw new HttpError(400, 'Invalid gold_category');
    }

    const grams = num(data.grams);
    if (grams <= 0) throw new HttpError(400, 'grams must be greater than 0');

    // Check available balance for this gold category
    const available = await this.oldGoldAvailableGrams(undefined, goldCategory);
    if (grams > available + 0.001) {
      throw new HttpError(
        400,
        `လက်ကျန်မလုံလောက်ပါ - ရွေးချယ်ထားသော အမျိုးအစားတွင် ${available}g သာရှိပါသည် (တောင်းဆိုထားမှု: ${grams}g)`
      );
    }

    const settings = await this.getShopSettings();
    const kyatToGrams = Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
    const kpy = gramsToKpy(grams, kyatToGrams);

    const dateStr = transferDate.replace(/-/g, '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    const transferNo = `ST-${dateStr}-${rand}`;

    const purity = String(
      data.purity ||
        (goldCategory === 'THAI_GOLD'
          ? 'THAI_GOLD'
          : goldCategory === 'PAE_16'
          ? 'MEELIN'
          : goldCategory === 'PAE_15'
          ? 'PE15A'
          : 'PE14A')
    );
    const description = data.description ? String(data.description).trim() : null;
    const notes = data.notes ? String(data.notes).trim() : null;

    const [res] = await getPool().query<ResultSetHeader>(
      `INSERT INTO old_gold_shop_transfers (
        transfer_no, item_name, description, transfer_date, gold_category,
        purity, grams, weight_kyat, weight_pae, weight_yway, notes
      ) VALUES (
        :transfer_no, :item_name, :description, :transfer_date, :gold_category,
        :purity, :grams, :weight_kyat, :weight_pae, :weight_yway, :notes
      )`,
      {
        transfer_no: transferNo,
        item_name: itemName,
        description,
        transfer_date: transferDate,
        gold_category: goldCategory,
        purity,
        grams,
        weight_kyat: kpy.kyat,
        weight_pae: kpy.pae,
        weight_yway: kpy.yway,
        notes,
      }
    );

    return {
      id: String(res.insertId),
      transfer_no: transferNo,
      item_name: itemName,
      description: description || '',
      transfer_date: transferDate,
      gold_category: goldCategory,
      purity,
      grams,
      weight: kpy,
      notes: notes || '',
      created_at: new Date().toISOString(),
    };
  },

  async deleteShopTransfer(id: string) {
    const numId = parseOptionalId(id);
    if (!numId) throw new HttpError(400, 'Invalid id');
    await getPool().query(`DELETE FROM old_gold_shop_transfers WHERE id = :id`, { id: numId });
    return { success: true };
  },

  async updateShopTransfer(id: string, data: Record<string, unknown>) {
    const numId = parseOptionalId(id);
    if (!numId) throw new HttpError(400, 'Invalid id');

    const [existingRows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM old_gold_shop_transfers WHERE id = :id`,
      { id: numId }
    );
    if (!existingRows.length) throw new HttpError(404, 'Record not found');
    const existing = existingRows[0];

    const itemName = data.item_name !== undefined ? String(data.item_name).trim() : existing.item_name;
    const description = data.description !== undefined ? String(data.description).trim() : existing.description;
    const notes = data.notes !== undefined ? String(data.notes).trim() : existing.notes;
    const transferDate = data.transfer_date !== undefined ? String(data.transfer_date).slice(0, 10) : String(existing.transfer_date).slice(0, 10);
    const goldCategory = data.gold_category !== undefined ? String(data.gold_category).toUpperCase() : existing.gold_category;

    let grams = num(existing.grams);
    let kpy = { kyat: num(existing.weight_kyat), pae: num(existing.weight_pae), yway: num(existing.weight_yway) };

    if (data.grams !== undefined) {
      grams = num(data.grams);
      if (grams <= 0) throw new HttpError(400, 'grams must be greater than 0');
      const available = await this.oldGoldAvailableGrams(undefined, goldCategory);
      const effectiveAvailable = available + num(existing.grams);
      if (grams > effectiveAvailable + 0.001) {
        throw new HttpError(400, `လက်ကျန်မလုံလောက်ပါ - အများဆုံး ${effectiveAvailable.toFixed(3)}g သာရှိပါသည်`);
      }
      const settings = await this.getShopSettings();
      const kyatToGrams = Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
      kpy = gramsToKpy(grams, kyatToGrams);
    }

    await getPool().query(
      `UPDATE old_gold_shop_transfers SET
        item_name = :item_name,
        description = :description,
        transfer_date = :transfer_date,
        gold_category = :gold_category,
        grams = :grams,
        weight_kyat = :weight_kyat,
        weight_pae = :weight_pae,
        weight_yway = :weight_yway,
        notes = :notes
      WHERE id = :id`,
      {
        id: numId,
        item_name: itemName,
        description: description || null,
        transfer_date: transferDate,
        gold_category: goldCategory,
        grams,
        weight_kyat: kpy.kyat,
        weight_pae: kpy.pae,
        weight_yway: kpy.yway,
        notes: notes || null,
      }
    );

    return {
      id: String(numId),
      transfer_no: existing.transfer_no,
      item_name: itemName,
      description: description || '',
      transfer_date: transferDate,
      gold_category: goldCategory,
      purity: existing.purity,
      grams,
      weight: kpy,
      notes: notes || '',
      created_at: String(existing.created_at),
    };
  },

  async listMelts() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM old_gold_melts ORDER BY melt_date DESC, created_at DESC`
    );
    return rows.map((r) => ({
      id: String(r.id),
      melt_no: String(r.melt_no),
      name: String(r.name),
      description: r.description ? String(r.description) : '',
      melt_date: String(r.melt_date).slice(0, 10),
      gold_category: String(r.gold_category),
      purity: String(r.purity),
      grams: num(r.grams),
      weight: {
        kyat: num(r.weight_kyat),
        pae: num(r.weight_pae),
        yway: num(r.weight_yway),
      },
      craft_fee: num(r.craft_fee),
      notes: r.notes ? String(r.notes) : '',
      created_at: String(r.created_at),
    }));
  },

  async createMelt(data: Record<string, unknown>) {
    const name = String(data.name || data.melt_name || '').trim();
    if (!name) throw new HttpError(400, 'name is required');

    const meltDate = String(data.melt_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const goldCategory = String(data.gold_category || 'PAE_16').toUpperCase();
    if (!['THAI_GOLD', 'PAE_16', 'PAE_15', 'PAE_14'].includes(goldCategory)) {
      throw new HttpError(400, 'Invalid gold_category');
    }

    const grams = num(data.grams);
    if (grams <= 0) throw new HttpError(400, 'grams must be greater than 0');

    const craftFee = Math.max(0, num(data.craft_fee));

    // Check available balance for this gold category
    const available = await this.oldGoldAvailableGrams(undefined, goldCategory);
    if (grams > available + 0.001) {
      throw new HttpError(
        400,
        `လက်ကျန်မလုံလောက်ပါ - ရွေးချယ်ထားသော အမျိုးအစားတွင် ${available}g သာရှိပါသည် (တောင်းဆိုထားမှု: ${grams}g)`
      );
    }

    const settings = await this.getShopSettings();
    const kyatToGrams = Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
    const kpy = gramsToKpy(grams, kyatToGrams);

    const dateStr = meltDate.replace(/-/g, '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    const meltNo = `MLT-${dateStr}-${rand}`;

    const purity = String(
      data.purity ||
        (goldCategory === 'THAI_GOLD'
          ? 'THAI_GOLD'
          : goldCategory === 'PAE_16'
          ? 'MEELIN'
          : goldCategory === 'PAE_15'
          ? 'PE15A'
          : 'PE14A')
    );
    const description = data.description ? String(data.description).trim() : null;
    const notes = data.notes ? String(data.notes).trim() : null;

    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [res] = await conn.query<ResultSetHeader>(
        `INSERT INTO old_gold_melts (
          melt_no, name, description, melt_date, gold_category,
          purity, grams, weight_kyat, weight_pae, weight_yway, craft_fee, notes
        ) VALUES (
          :melt_no, :name, :description, :melt_date, :gold_category,
          :purity, :grams, :weight_kyat, :weight_pae, :weight_yway, :craft_fee, :notes
        )`,
        {
          melt_no: meltNo,
          name,
          description,
          melt_date: meltDate,
          gold_category: goldCategory,
          purity,
          grams,
          weight_kyat: kpy.kyat,
          weight_pae: kpy.pae,
          weight_yway: kpy.yway,
          craft_fee: craftFee,
          notes,
        }
      );

      if (craftFee > 0) {
        await insertLedger(conn, {
          type: 'EXPENSE',
          category: 'GOLDSMITH_FEE',
          amount: craftFee,
          description: `အရည်ကျိုလက်ခ ${meltNo} (${name})`,
          reference_no: meltNo,
          date: meltDate,
        });
      }

      await conn.commit();
      return {
        id: String(res.insertId),
        melt_no: meltNo,
        name,
        description: description || '',
        melt_date: meltDate,
        gold_category: goldCategory,
        purity,
        grams,
        weight: kpy,
        craft_fee: craftFee,
        notes: notes || '',
        created_at: new Date().toISOString(),
      };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async deleteMelt(id: string) {
    const numId = parseOptionalId(id);
    if (!numId) throw new HttpError(400, 'Invalid id');
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT melt_no FROM old_gold_melts WHERE id = :id FOR UPDATE`,
        { id: numId }
      );
      if (!rows[0]) throw new HttpError(404, 'Record not found');
      const meltNo = String(rows[0].melt_no);
      await conn.query(`DELETE FROM financial_ledger WHERE reference_no = :ref`, {
        ref: meltNo,
      });
      await conn.query(`DELETE FROM old_gold_melts WHERE id = :id`, { id: numId });
      await conn.commit();
      return { success: true };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async updateMelt(id: string, data: Record<string, unknown>) {
    const numId = parseOptionalId(id);
    if (!numId) throw new HttpError(400, 'Invalid id');

    const [existingRows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM old_gold_melts WHERE id = :id`,
      { id: numId }
    );
    if (!existingRows.length) throw new HttpError(404, 'Record not found');
    const existing = existingRows[0];

    const name = data.name !== undefined ? String(data.name).trim() : existing.name;
    const description = data.description !== undefined ? String(data.description).trim() : existing.description;
    const notes = data.notes !== undefined ? String(data.notes).trim() : existing.notes;
    const meltDate = data.melt_date !== undefined ? String(data.melt_date).slice(0, 10) : String(existing.melt_date).slice(0, 10);
    const goldCategory = data.gold_category !== undefined ? String(data.gold_category).toUpperCase() : existing.gold_category;
    const craftFee =
      data.craft_fee !== undefined ? Math.max(0, num(data.craft_fee)) : num(existing.craft_fee);

    let grams = num(existing.grams);
    let kpy = { kyat: num(existing.weight_kyat), pae: num(existing.weight_pae), yway: num(existing.weight_yway) };

    if (data.grams !== undefined) {
      grams = num(data.grams);
      if (grams <= 0) throw new HttpError(400, 'grams must be greater than 0');
      const available = await this.oldGoldAvailableGrams(undefined, goldCategory);
      const effectiveAvailable = available + num(existing.grams);
      if (grams > effectiveAvailable + 0.001) {
        throw new HttpError(400, `လက်ကျန်မလုံလောက်ပါ - အများဆုံး ${effectiveAvailable.toFixed(3)}g သာရှိပါသည်`);
      }
      const settings = await this.getShopSettings();
      const kyatToGrams = Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
      kpy = gramsToKpy(grams, kyatToGrams);
    }

    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        `UPDATE old_gold_melts SET
          name = :name,
          description = :description,
          melt_date = :melt_date,
          gold_category = :gold_category,
          grams = :grams,
          weight_kyat = :weight_kyat,
          weight_pae = :weight_pae,
          weight_yway = :weight_yway,
          craft_fee = :craft_fee,
          notes = :notes
        WHERE id = :id`,
        {
          id: numId,
          name,
          description: description || null,
          melt_date: meltDate,
          gold_category: goldCategory,
          grams,
          weight_kyat: kpy.kyat,
          weight_pae: kpy.pae,
          weight_yway: kpy.yway,
          craft_fee: craftFee,
          notes: notes || null,
        }
      );

      const meltNo = String(existing.melt_no);
      await conn.query(`DELETE FROM financial_ledger WHERE reference_no = :ref`, {
        ref: meltNo,
      });
      if (craftFee > 0) {
        await insertLedger(conn, {
          type: 'EXPENSE',
          category: 'GOLDSMITH_FEE',
          amount: craftFee,
          description: `အရည်ကျိုလက်ခ ${meltNo} (${name})`,
          reference_no: meltNo,
          date: meltDate,
        });
      }

      await conn.commit();
      return {
        id: String(numId),
        melt_no: meltNo,
        name,
        description: description || '',
        melt_date: meltDate,
        gold_category: goldCategory,
        purity: existing.purity,
        grams,
        weight: kpy,
        craft_fee: craftFee,
        notes: notes || '',
        created_at: String(existing.created_at),
      };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async listOtherOutflows() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM old_gold_other_outflows ORDER BY outflow_date DESC, created_at DESC`
    );
    return rows.map((r) => ({
      id: String(r.id),
      outflow_no: String(r.outflow_no),
      name: String(r.name),
      description: r.description ? String(r.description) : '',
      outflow_date: String(r.outflow_date).slice(0, 10),
      gold_category: String(r.gold_category),
      purity: String(r.purity),
      grams: num(r.grams),
      weight: {
        kyat: num(r.weight_kyat),
        pae: num(r.weight_pae),
        yway: num(r.weight_yway),
      },
      received_amount: num(r.received_amount),
      notes: r.notes ? String(r.notes) : '',
      created_at: String(r.created_at),
    }));
  },

  async createOtherOutflow(data: Record<string, unknown>) {
    const name = String(data.name || '').trim();
    if (!name) throw new HttpError(400, 'name is required');

    const description = String(data.description || '').trim();
    if (!description) throw new HttpError(400, 'description is required');

    const outflowDate = String(data.outflow_date || new Date().toISOString().slice(0, 10)).slice(
      0,
      10
    );
    const goldCategory = String(data.gold_category || 'PAE_16').toUpperCase();
    if (!['THAI_GOLD', 'PAE_16', 'PAE_15', 'PAE_14'].includes(goldCategory)) {
      throw new HttpError(400, 'Invalid gold_category');
    }

    const grams = num(data.grams);
    if (grams <= 0) throw new HttpError(400, 'grams must be greater than 0');

    const receivedAmount = Math.max(0, num(data.received_amount));

    const available = await this.oldGoldAvailableGrams(undefined, goldCategory);
    if (grams > available + 0.001) {
      throw new HttpError(
        400,
        `လက်ကျန်မလုံလောက်ပါ - ရွေးချယ်ထားသော အမျိုးအစားတွင် ${available}g သာရှိပါသည် (တောင်းဆိုထားမှု: ${grams}g)`
      );
    }

    const settings = await this.getShopSettings();
    const kyatToGrams =
      Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
    const kpy = gramsToKpy(grams, kyatToGrams);

    const dateStr = outflowDate.replace(/-/g, '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    const outflowNo = `OO-${dateStr}-${rand}`;

    const purity = String(
      data.purity ||
        (goldCategory === 'THAI_GOLD'
          ? 'THAI_GOLD'
          : goldCategory === 'PAE_16'
            ? 'MEELIN'
            : goldCategory === 'PAE_15'
              ? 'PE15A'
              : 'PE14A')
    );
    const notes = data.notes ? String(data.notes).trim() : null;

    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [res] = await conn.query<ResultSetHeader>(
        `INSERT INTO old_gold_other_outflows (
          outflow_no, name, description, outflow_date, gold_category,
          purity, grams, weight_kyat, weight_pae, weight_yway, received_amount, notes
        ) VALUES (
          :outflow_no, :name, :description, :outflow_date, :gold_category,
          :purity, :grams, :weight_kyat, :weight_pae, :weight_yway, :received_amount, :notes
        )`,
        {
          outflow_no: outflowNo,
          name,
          description,
          outflow_date: outflowDate,
          gold_category: goldCategory,
          purity,
          grams,
          weight_kyat: kpy.kyat,
          weight_pae: kpy.pae,
          weight_yway: kpy.yway,
          received_amount: receivedAmount,
          notes,
        }
      );

      if (receivedAmount > 0) {
        await insertLedger(conn, {
          type: 'INCOME',
          category: 'OTHER_INCOME',
          amount: receivedAmount,
          description: `အခြားအထွက် ပြန်ရငွေ ${outflowNo} (${name})`,
          reference_no: outflowNo,
          date: outflowDate,
        });
      }

      await conn.commit();
      return {
        id: String(res.insertId),
        outflow_no: outflowNo,
        name,
        description,
        outflow_date: outflowDate,
        gold_category: goldCategory,
        purity,
        grams,
        weight: kpy,
        received_amount: receivedAmount,
        notes: notes || '',
        created_at: new Date().toISOString(),
      };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async deleteOtherOutflow(id: string) {
    const numId = parseOptionalId(id);
    if (!numId) throw new HttpError(400, 'Invalid id');
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT outflow_no FROM old_gold_other_outflows WHERE id = :id FOR UPDATE`,
        { id: numId }
      );
      if (!rows[0]) throw new HttpError(404, 'Record not found');
      const outflowNo = String(rows[0].outflow_no);
      await conn.query(`DELETE FROM financial_ledger WHERE reference_no = :ref`, {
        ref: outflowNo,
      });
      await conn.query(`DELETE FROM old_gold_other_outflows WHERE id = :id`, { id: numId });
      await conn.commit();
      return { success: true };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async updateOtherOutflow(id: string, data: Record<string, unknown>) {
    const numId = parseOptionalId(id);
    if (!numId) throw new HttpError(400, 'Invalid id');

    const [existingRows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM old_gold_other_outflows WHERE id = :id`,
      { id: numId }
    );
    if (!existingRows.length) throw new HttpError(404, 'Record not found');
    const existing = existingRows[0];

    const name = data.name !== undefined ? String(data.name).trim() : existing.name;
    const description =
      data.description !== undefined ? String(data.description).trim() : existing.description;
    const notes = data.notes !== undefined ? String(data.notes).trim() : existing.notes;
    const outflowDate =
      data.outflow_date !== undefined
        ? String(data.outflow_date).slice(0, 10)
        : String(existing.outflow_date).slice(0, 10);
    const goldCategory =
      data.gold_category !== undefined
        ? String(data.gold_category).toUpperCase()
        : existing.gold_category;
    const receivedAmount =
      data.received_amount !== undefined
        ? Math.max(0, num(data.received_amount))
        : num(existing.received_amount);

    let grams = num(existing.grams);
    let kpy = {
      kyat: num(existing.weight_kyat),
      pae: num(existing.weight_pae),
      yway: num(existing.weight_yway),
    };

    if (data.grams !== undefined) {
      grams = num(data.grams);
      if (grams <= 0) throw new HttpError(400, 'grams must be greater than 0');
      const available = await this.oldGoldAvailableGrams(undefined, goldCategory);
      const effectiveAvailable = available + num(existing.grams);
      if (grams > effectiveAvailable + 0.001) {
        throw new HttpError(
          400,
          `လက်ကျန်မလုံလောက်ပါ - အများဆုံး ${effectiveAvailable.toFixed(3)}g သာရှိပါသည်`
        );
      }
      const settings = await this.getShopSettings();
      const kyatToGrams =
        Number(settings.kyat_to_grams) > 0 ? Number(settings.kyat_to_grams) : KYAT_TO_GRAMS;
      kpy = gramsToKpy(grams, kyatToGrams);
    }

    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        `UPDATE old_gold_other_outflows SET
          name = :name,
          description = :description,
          outflow_date = :outflow_date,
          gold_category = :gold_category,
          grams = :grams,
          weight_kyat = :weight_kyat,
          weight_pae = :weight_pae,
          weight_yway = :weight_yway,
          received_amount = :received_amount,
          notes = :notes
        WHERE id = :id`,
        {
          id: numId,
          name,
          description: description || null,
          outflow_date: outflowDate,
          gold_category: goldCategory,
          grams,
          weight_kyat: kpy.kyat,
          weight_pae: kpy.pae,
          weight_yway: kpy.yway,
          received_amount: receivedAmount,
          notes: notes || null,
        }
      );

      const outflowNo = String(existing.outflow_no);
      await conn.query(`DELETE FROM financial_ledger WHERE reference_no = :ref`, {
        ref: outflowNo,
      });
      if (receivedAmount > 0) {
        await insertLedger(conn, {
          type: 'INCOME',
          category: 'OTHER_INCOME',
          amount: receivedAmount,
          description: `အခြားအထွက် ပြန်ရငွေ ${outflowNo} (${name})`,
          reference_no: outflowNo,
          date: outflowDate,
        });
      }

      await conn.commit();
      return {
        id: String(numId),
        outflow_no: outflowNo,
        name,
        description: description || '',
        outflow_date: outflowDate,
        gold_category: goldCategory,
        purity: existing.purity,
        grams,
        weight: kpy,
        received_amount: receivedAmount,
        notes: notes || '',
        created_at: String(existing.created_at),
      };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async createGoldsmithJob(data: Record<string, unknown>) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const sourceType = String(data.source_type || '').toUpperCase();
      if (!['INVENTORY', 'ORDER', 'OLD_GOLD'].includes(sourceType)) {
        throw new HttpError(400, 'source_type must be INVENTORY, ORDER, or OLD_GOLD');
      }
      const craftFee = num(data.craft_fee);
      const notes = data.notes != null ? String(data.notes) : null;
      const returnDueRaw =
        data.return_due_date != null ? String(data.return_due_date).slice(0, 10) : '';
      if (!returnDueRaw || !/^\d{4}-\d{2}-\d{2}$/.test(returnDueRaw)) {
        throw new HttpError(400, 'return_due_date is required (YYYY-MM-DD)');
      }
      const returnDueDate = returnDueRaw;
      const jobNo = String(data.job_no || generateInvoiceNo('GS'));

      let inventoryItemId: number | null = null;
      let orderId: number | null = null;
      let itemName = String(data.item_name || '');
      let category = String(data.category || '');
      let purity = String(data.purity || '');
      let itemType = String(data.item_type || 'MYANMAR_GOLD');
      let weight: WeightKPY = {
        kyat: num((data.weight as WeightKPY)?.kyat ?? data.weight_kyat),
        pae: num((data.weight as WeightKPY)?.pae ?? data.weight_pae),
        yway: num((data.weight as WeightKPY)?.yway ?? data.weight_yway),
      };
      let thaiUnit: number | null =
        data.thai_weight_unit != null ? num(data.thai_weight_unit) : null;
      let sourceGrams = num(data.source_grams);
      let sourcePurity: string | null = data.source_purity ? String(data.source_purity) : null;
      let sourceCategory: string | null = data.source_category
        ? String(data.source_category)
        : null;

      if (sourceType === 'INVENTORY') {
        const invId = parseId(String(data.inventory_item_id || ''));
        const [invRows] = await conn.query<RowDataPacket[]>(
          `SELECT * FROM inventory_items WHERE id = :id FOR UPDATE`,
          { id: invId }
        );
        if (!invRows[0]) throw new HttpError(404, 'Inventory item not found');
        if (String(invRows[0].status) !== 'IN_STOCK') {
          throw new HttpError(400, 'Item must be IN_STOCK to send to goldsmith');
        }
        const [openJobs] = await conn.query<RowDataPacket[]>(
          `SELECT id FROM goldsmith_jobs
           WHERE inventory_item_id = :id AND status = 'SENT' LIMIT 1`,
          { id: invId }
        );
        if (openJobs[0]) throw new HttpError(400, 'Item already sent to goldsmith');

        await conn.query(
          `UPDATE inventory_items SET status = 'WITH_GOLDSMITH' WHERE id = :id`,
          { id: invId }
        );
        inventoryItemId = invId;
        itemName = String(invRows[0].name_mm || invRows[0].name);
        category = String(invRows[0].category);
        purity = String(invRows[0].purity);
        itemType = String(invRows[0].item_type);
        weight = {
          kyat: num(invRows[0].net_weight_kyat),
          pae: num(invRows[0].net_weight_pae),
          yway: num(invRows[0].net_weight_yway),
        };
        thaiUnit =
          invRows[0].thai_weight_unit != null ? num(invRows[0].thai_weight_unit) : null;
        sourceGrams =
          thaiUnit && thaiUnit > 0
            ? thaiUnit
            : kpyToGrams(weight, Number((await this.getShopSettings()).kyat_to_grams) || KYAT_TO_GRAMS);
      } else if (sourceType === 'ORDER') {
        const oid = parseId(String(data.order_id || ''));
        const [ordRows] = await conn.query<RowDataPacket[]>(
          `SELECT * FROM orders WHERE id = :id FOR UPDATE`,
          { id: oid }
        );
        if (!ordRows[0]) throw new HttpError(404, 'Order not found');
        if (['COMPLETED', 'CANCELLED'].includes(String(ordRows[0].status))) {
          throw new HttpError(400, 'Cannot send completed/cancelled order');
        }
        const [openJobs] = await conn.query<RowDataPacket[]>(
          `SELECT id FROM goldsmith_jobs
           WHERE order_id = :id AND status IN ('SENT', 'RETURNED') LIMIT 1`,
          { id: oid }
        );
        if (openJobs[0]) throw new HttpError(400, 'Order already has an active goldsmith job');

        // Material from အဟောင်းထည် အဝင် (same pool as OLD_GOLD goldsmith outflow)
        sourcePurity = data.source_purity
          ? String(data.source_purity)
          : data.purity
            ? String(data.purity)
            : '';
        sourceCategory = data.source_category
          ? String(data.source_category)
          : data.category
            ? String(data.category)
            : null;
        sourceGrams = num(data.source_grams);
        if (sourceGrams <= 0) {
          throw new HttpError(400, 'source_grams required — select old-gold weight to send');
        }
        if (!sourceCategory && !sourcePurity) {
          throw new HttpError(400, 'source_category or source_purity required');
        }
        const available = await this.oldGoldAvailableGrams(
          sourcePurity || undefined,
          sourceCategory || undefined
        );
        if (sourceGrams > available + 0.001) {
          throw new HttpError(
            400,
            `Insufficient old gold: available ${available}g, requested ${sourceGrams}g`
          );
        }

        await conn.query(`UPDATE orders SET status = 'IN_PRODUCTION' WHERE id = :id`, {
          id: oid,
        });
        orderId = oid;
        itemName = String(ordRows[0].description || 'အော်ဒါပစ္စည်း');
        // Finished-item snapshot from order; material snapshot from old-gold selection
        category = String(ordRows[0].item_type || sourceCategory || '');
        purity = String(ordRows[0].purity || sourcePurity || 'MEELIN');
        itemType = purity === 'THAI_GOLD' || sourcePurity === 'THAI_GOLD' ? 'THAI_GOLD' : 'MYANMAR_GOLD';
        weight = {
          kyat: num(ordRows[0].target_weight_kyat),
          pae: num(ordRows[0].target_weight_pae),
          yway: num(ordRows[0].target_weight_yway),
        };
        thaiUnit = itemType === 'THAI_GOLD' ? sourceGrams : null;
      } else {
        // OLD_GOLD — melt from shared pool (purity/category optional)
        sourcePurity = data.source_purity
          ? String(data.source_purity)
          : data.purity
            ? String(data.purity)
            : '';
        sourceCategory = data.source_category
          ? String(data.source_category)
          : data.category
            ? String(data.category)
            : null;
        purity = sourcePurity || 'MEELIN';
        category = sourceCategory || 'OLD_GOLD';
        itemType = purity === 'THAI_GOLD' ? 'THAI_GOLD' : 'MYANMAR_GOLD';
        itemName = String(data.item_name || 'အဟောင်းထည် အရည်ကျို');
        sourceGrams = num(data.source_grams);
        if (sourceGrams <= 0) throw new HttpError(400, 'source_grams required');
        // Shared pool when no purity/category filter
        const available = await this.oldGoldAvailableGrams(
          sourcePurity || undefined,
          sourceCategory || undefined
        );
        if (sourceGrams > available + 0.001) {
          throw new HttpError(
            400,
            `Insufficient old gold: available ${available}g, requested ${sourceGrams}g`
          );
        }
        thaiUnit = itemType === 'THAI_GOLD' ? sourceGrams : null;
        const settings = await this.getShopSettings();
        const k2g = Number(settings.kyat_to_grams) || KYAT_TO_GRAMS;
        // Approximate KPY from grams for snapshot
        const yway = Math.round((sourceGrams / k2g) * 128);
        weight = {
          kyat: Math.floor(yway / 128),
          pae: Math.floor((yway % 128) / 8),
          yway: yway % 8,
        };
      }

      const [result] = await conn.query<ResultSetHeader>(
        `INSERT INTO goldsmith_jobs (
          job_no, source_type, status, inventory_item_id, order_id,
          item_name, category, purity, item_type,
          weight_kyat, weight_pae, weight_yway, thai_weight_unit,
          source_grams, source_purity, source_category,
          craft_fee, return_due_date, notes
        ) VALUES (
          :job_no, :source_type, 'SENT', :inventory_item_id, :order_id,
          :item_name, :category, :purity, :item_type,
          :weight_kyat, :weight_pae, :weight_yway, :thai_weight_unit,
          :source_grams, :source_purity, :source_category,
          :craft_fee, :return_due_date, :notes
        )`,
        {
          job_no: jobNo,
          source_type: sourceType,
          inventory_item_id: inventoryItemId,
          order_id: orderId,
          item_name: itemName,
          category,
          purity,
          item_type: itemType,
          weight_kyat: weight.kyat,
          weight_pae: weight.pae,
          weight_yway: weight.yway,
          thai_weight_unit: thaiUnit,
          source_grams: sourceGrams,
          source_purity: sourcePurity,
          source_category: sourceCategory,
          craft_fee: craftFee,
          return_due_date: returnDueDate,
          notes,
        }
      );

      await conn.commit();
      return this.getGoldsmithJob(strId(result.insertId));
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async returnGoldsmithJob(id: string, data: Record<string, unknown> = {}) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const jobId = parseId(id);
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM goldsmith_jobs WHERE id = :id FOR UPDATE`,
        { id: jobId }
      );
      if (!rows[0]) throw new HttpError(404, 'Goldsmith job not found');
      if (String(rows[0].status) !== 'SENT') {
        throw new HttpError(400, 'Job is not in SENT status');
      }

      const craftFee =
        data.craft_fee != null ? num(data.craft_fee) : num(rows[0].craft_fee);
      const today = new Date().toISOString().slice(0, 10);
      let returnedInventoryId: number | null = null;

      if (String(rows[0].source_type) === 'INVENTORY' && rows[0].inventory_item_id) {
        await conn.query(
          `UPDATE inventory_items SET status = 'IN_STOCK' WHERE id = :id`,
          { id: rows[0].inventory_item_id }
        );
      } else if (String(rows[0].source_type) === 'ORDER' && rows[0].order_id) {
        await conn.query(
          `UPDATE orders SET status = 'READY_FOR_PICKUP' WHERE id = :id`,
          { id: rows[0].order_id }
        );
      } else if (String(rows[0].source_type) === 'OLD_GOLD') {
        const invPayload = (data.inventory as Record<string, unknown>) || data;
        if (!invPayload.name && !invPayload.name_mm) {
          throw new HttpError(400, 'inventory fields required when returning old-gold melt');
        }
        // Commit first then create inventory outside? Better create inside via separate connection-less path
        // Use insert with same connection by calling SQL here mirroring addInventoryItem essentials
        const gross: WeightKPY = {
          kyat: num(invPayload.weight_kyat),
          pae: num(invPayload.weight_pae),
          yway: num(invPayload.weight_yway),
        };
        const gemstone: WeightKPY = {
          kyat: num(invPayload.gemstone_weight_kyat),
          pae: num(invPayload.gemstone_weight_pae),
          yway: num(invPayload.gemstone_weight_yway),
        };
        const craftDedPae = num(invPayload.craft_deduction_pae ?? invPayload.deduction_pae);
        const craftDedYway = num(invPayload.craft_deduction_yway ?? invPayload.deduction_yway);
        const profitDedPae = num(invPayload.profit_deduction_pae);
        const profitDedYway = num(invPayload.profit_deduction_yway);
        const totalDedPae = craftDedPae + profitDedPae;
        const totalDedYway = craftDedYway + profitDedYway;
        const net =
          invPayload.net_weight_kyat != null
            ? {
                kyat: num(invPayload.net_weight_kyat),
                pae: num(invPayload.net_weight_pae),
                yway: num(invPayload.net_weight_yway),
              }
            : calculateNetFromParts(gross, gemstone, totalDedPae, totalDedYway);
        const prices = await this.listPrices();
        const pure16 = prices.find((p) => p.gold_type === 'MEELIN')?.price_per_kyat || 5750000;
        const purity = String(invPayload.purity || rows[0].purity || 'MEELIN');
        const itemType = String(invPayload.item_type ?? rows[0].item_type ?? 'MYANMAR_GOLD');
        const craftTotal =
          num(invPayload.craftsmanship_fee) + num(invPayload.craftsmanship_profit_fee);
        const stoneTotal =
          num(invPayload.stone_price) + num(invPayload.stone_profit_price);
        const thaiUnit =
          invPayload.thai_weight_unit != null ? num(invPayload.thai_weight_unit) : null;
        const estimated =
          invPayload.selling_price_estimated != null &&
          num(invPayload.selling_price_estimated) > 0
            ? num(invPayload.selling_price_estimated)
            : estimateSellingPrice({
                purity,
                itemType,
                netWeight: net,
                thaiWeightUnit: thaiUnit,
                craftsmanshipFee: craftTotal,
                stonePrice: stoneTotal,
                pricePerKyat16Pe: pure16,
                specificSellPrice: this.getLivePriceForPurity(prices, purity),
                thaiRatePerKyat: this.getLivePriceForPurity(prices, 'THAI_GOLD'),
              });
        const barcode =
          invPayload.barcode && String(invPayload.barcode).trim()
            ? String(invPayload.barcode).trim()
            : await this.allocateUniqueBarcode();
        const category = await this.assertActiveCategoryCode(
          invPayload.category || rows[0].source_category || rows[0].category || 'OTHER'
        );
        const [invResult] = await conn.query<ResultSetHeader>(
          `INSERT INTO inventory_items (
            barcode, category, name, name_mm,
            weight_kyat, weight_pae, weight_yway,
            gemstone_weight_kyat, gemstone_weight_pae, gemstone_weight_yway,
            craft_deduction_pae, craft_deduction_yway,
            profit_deduction_pae, profit_deduction_yway,
            deduction_pae, deduction_yway,
            net_weight_kyat, net_weight_pae, net_weight_yway,
            purity, item_type, thai_weight_unit, craftsmanship_fee, craftsmanship_profit_fee,
            stone_price, stone_profit_price, selling_price_estimated, status, image_url
          ) VALUES (
            :barcode, :category, :name, :name_mm,
            :weight_kyat, :weight_pae, :weight_yway,
            :gemstone_weight_kyat, :gemstone_weight_pae, :gemstone_weight_yway,
            :craft_deduction_pae, :craft_deduction_yway,
            :profit_deduction_pae, :profit_deduction_yway,
            :deduction_pae, :deduction_yway,
            :net_weight_kyat, :net_weight_pae, :net_weight_yway,
            :purity, :item_type, :thai_weight_unit, :craftsmanship_fee, :craftsmanship_profit_fee,
            :stone_price, :stone_profit_price, :selling_price_estimated, 'IN_STOCK', :image_url
          )`,
          {
            barcode,
            category,
            name: invPayload.name || invPayload.name_mm,
            name_mm: invPayload.name_mm || invPayload.name,
            weight_kyat: gross.kyat,
            weight_pae: gross.pae,
            weight_yway: gross.yway,
            gemstone_weight_kyat: gemstone.kyat,
            gemstone_weight_pae: gemstone.pae,
            gemstone_weight_yway: gemstone.yway,
            craft_deduction_pae: craftDedPae,
            craft_deduction_yway: craftDedYway,
            profit_deduction_pae: profitDedPae,
            profit_deduction_yway: profitDedYway,
            deduction_pae: totalDedPae,
            deduction_yway: totalDedYway,
            net_weight_kyat: net.kyat,
            net_weight_pae: net.pae,
            net_weight_yway: net.yway,
            purity,
            item_type: itemType,
            thai_weight_unit: thaiUnit,
            craftsmanship_fee: num(invPayload.craftsmanship_fee),
            craftsmanship_profit_fee: num(invPayload.craftsmanship_profit_fee),
            stone_price: num(invPayload.stone_price),
            stone_profit_price: num(invPayload.stone_profit_price),
            selling_price_estimated: estimated,
            image_url: invPayload.image_url ?? null,
          } as any
        );
        returnedInventoryId = invResult.insertId;
      }

      if (craftFee > 0) {
        await insertLedger(conn, {
          type: 'EXPENSE',
          category: 'GOLDSMITH_FEE',
          amount: craftFee,
          description: `ပန်းထိမ်လက်ခ ${rows[0].job_no} (${rows[0].item_name})`,
          reference_no: String(rows[0].job_no),
          date: today,
        });
      }

      await conn.query(
        `UPDATE goldsmith_jobs SET
           status = 'RETURNED',
           craft_fee = :craft_fee,
           fee_paid = 1,
           fee_paid_at = NOW(),
           returned_at = NOW(),
           returned_inventory_id = :returned_inventory_id
         WHERE id = :id`,
        {
          craft_fee: craftFee,
          returned_inventory_id: returnedInventoryId,
          id: jobId,
        }
      );

      await conn.commit();
      return this.getGoldsmithJob(id);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async handoffGoldsmithJob(id: string, data: Record<string, unknown>) {
    const job = await this.getGoldsmithJob(id);
    if (job.source_type !== 'ORDER') {
      throw new HttpError(400, 'Handoff is only for ORDER jobs');
    }
    if (job.status !== 'RETURNED') {
      throw new HttpError(400, 'Job must be RETURNED before handoff');
    }
    if (!job.order_id) throw new HttpError(400, 'Job has no linked order');

    const [ordRows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM orders WHERE id = :id`,
      { id: parseId(job.order_id) }
    );
    if (!ordRows[0]) throw new HttpError(404, 'Order not found');
    const order = mapOrder(ordRows[0]);

    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) throw new HttpError(400, 'Sale items required');

    const invoiceNo = String(data.invoice_no || generateInvoiceNo('INV'));
    const paidAmount = num(data.paid_amount);
    const depositCredit = num(data.deposit_credit ?? order.deposit_amount);

    const txn = await this.createTransaction({
      invoice_no: invoiceNo,
      customer_id: order.customer_id || '',
      customer_name: order.customer_name,
      customer_phone: order.customer_phone,
      transaction_type: 'SALE',
      items,
      gold_price_snapshot: num(data.gold_price_snapshot ?? order.gold_rate_snapshot),
      craftsmanship_total: num(data.craftsmanship_total),
      stone_total: num(data.stone_total),
      discount_amount: num(data.discount_amount ?? depositCredit),
      tax_amount: 0,
      total_amount: num(data.total_amount),
      paid_amount: paidAmount,
      remaining_amount: num(data.remaining_amount),
      payment_method: data.payment_method || 'CASH',
      notes:
        data.notes ||
        `ပန်းထိမ်အပ်ရှင်း — Order ${order.order_no} (စရံ ${depositCredit} နှုတ်ပြီး)`,
      use_client_total: true,
      add_to_stock: false,
    });

    // Settle order remaining + mark completed (via_sale avoids double CUSTOM_ORDER ledger;
    // SALE already posted GOLD_SALE for paid_amount)
    await this.updateOrderStatus(job.order_id, 'COMPLETED', undefined, { via_sale: true });

    await getPool().query(
      `UPDATE goldsmith_jobs SET
         status = 'HANDED_OVER',
         sale_transaction_id = :txn_id,
         handed_over_at = NOW()
       WHERE id = :id`,
      { txn_id: parseId(txn.id), id: parseId(id) }
    );

    return {
      job: await this.getGoldsmithJob(id),
      transaction: txn,
    };
  },

  async listPawns() {
    const pool = getPool();
    // Keep DB status aligned with contract due_date (bidirectional)
    await pool.query(
      `UPDATE pawn_records SET status = 'OVERDUE'
       WHERE status = 'ACTIVE' AND due_date IS NOT NULL AND due_date < CURDATE()`
    );
    await pool.query(
      `UPDATE pawn_records SET status = 'ACTIVE'
       WHERE status = 'OVERDUE' AND (due_date IS NULL OR due_date >= CURDATE())`
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM pawn_records ORDER BY id DESC`
    );
    return rows.map(mapPawn);
  },

  async listPawnInterestPayments() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT p.*,
              p.covered_until_date AS payment_last_interest_date,
              r.customer_name, r.customer_phone, r.item_name, r.item_type, r.gold_kind, r.purity,
              r.weight_kyat, r.weight_pae, r.weight_yway, r.weight_grams,
              r.loan_amount, r.loan_amount_baht,
              r.next_interest_date,
              r.vno, r.pawn_ticket_no, r.due_date
       FROM pawn_interest_payments p
       LEFT JOIN pawn_records r ON r.id = p.pawn_id
       ORDER BY p.id DESC`
    );
    return rows.map(mapPawnInterest);
  },

  async updatePawn(id: string, data: Record<string, unknown>) {
    const pawnId = parseId(id);
    const allowed = [
      'status',
      'accrued_interest',
      'loan_amount',
      'loan_amount_baht',
      'monthly_interest_rate',
      'loss_months',
      'start_date',
      'due_date',
      'item_name',
      'item_type',
      'gold_kind',
      'purity',
      'customer_name',
      'customer_phone',
      'notes',
      'last_interest_date',
      'next_interest_date',
      'vno',
      'weight_kyat',
      'weight_pae',
      'weight_yway',
      'weight_grams',
      'evaluated_value',
    ] as const;
    const sets: string[] = [];
    const params: Record<string, unknown> = { id: pawnId };
    for (const key of allowed) {
      if (data[key] !== undefined) {
        sets.push(`\`${key}\` = :${key}`);
        params[key] = data[key];
      }
    }
    // Keep due_date = last_interest_date + loss_months when either changes
    if (data.last_interest_date !== undefined || data.loss_months !== undefined) {
      const [cur] = await getPool().query<RowDataPacket[]>(
        `SELECT last_interest_date, start_date, loss_months FROM pawn_records WHERE id = :id`,
        { id: pawnId }
      );
      if (cur[0]) {
        const last =
          data.last_interest_date !== undefined
            ? String(data.last_interest_date).slice(0, 10)
            : String(cur[0].last_interest_date || cur[0].start_date).slice(0, 10);
        const loss = Math.max(
          1,
          data.loss_months !== undefined ? num(data.loss_months, 3) : num(cur[0].loss_months, 3)
        );
        params.due_date = addMonthsISO(last, loss);
        if (!sets.some((s) => s.includes('`due_date`'))) {
          sets.push('`due_date` = :due_date');
        }
      }
    }
    if (!sets.length) throw new HttpError(400, 'No fields to update');
    if (data.vno !== undefined) {
      const vnoVal = data.vno != null && String(data.vno).trim() ? String(data.vno).trim() : null;
      params.vno = vnoVal;
      const pool = getPool();
      const conn = await pool.getConnection();
      try {
        await this.assertPawnVnoUnique(conn, vnoVal, pawnId);
      } finally {
        conn.release();
      }
    }
    await getPool().query(`UPDATE pawn_records SET ${sets.join(', ')} WHERE id = :id`, params as any);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM pawn_records WHERE id = :id`,
      { id: pawnId }
    );
    if (!rows[0]) throw new HttpError(404, 'Pawn record not found');
    return mapPawn(rows[0]);
  },

  async deletePawn(id: string) {
    const pawnId = parseId(id);
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT id, pawn_ticket_no FROM pawn_records WHERE id = :id FOR UPDATE`,
        { id: pawnId }
      );
      if (!rows[0]) throw new HttpError(404, 'Pawn record not found');
      const ticketNo = String(rows[0].pawn_ticket_no || '');

      // Clean up financial ledger entries (pawn loan disbursements and redemption records)
      if (ticketNo) {
        await conn.query(
          `DELETE FROM financial_ledger WHERE reference_no = :ticketNo`,
          { ticketNo }
        );
      }

      // Also clean up interest payment vouchers from financial ledger
      const [payments] = await conn.query<RowDataPacket[]>(
        `SELECT voucher_no FROM pawn_interest_payments WHERE pawn_id = :id`,
        { id: pawnId }
      );
      for (const p of payments) {
        if (p.voucher_no) {
          await conn.query(
            `DELETE FROM financial_ledger WHERE reference_no = :vno AND category = 'PAWN_INTEREST'`,
            { vno: p.voucher_no }
          );
        }
      }

      await conn.query(`DELETE FROM pawn_records WHERE id = :id`, { id: pawnId });
      await conn.commit();
      return { id: String(pawnId) };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async deletePawnInterestPayment(id: string) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const paymentId = parseId(id);
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM pawn_interest_payments WHERE id = :id FOR UPDATE`,
        { id: paymentId }
      );
      if (!rows[0]) throw new HttpError(404, 'Interest payment not found');
      const payment = rows[0];
      const pawnId = num(payment.pawn_id);
      const interestKyat = num(payment.interest_kyat);
      const interestBaht = num(payment.interest_baht);
      const voucherNo = String(payment.voucher_no || '');

      const [pawnRows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM pawn_records WHERE id = :id FOR UPDATE`,
        { id: pawnId }
      );
      if (!pawnRows[0]) throw new HttpError(404, 'Pawn record not found');

      await conn.query(`DELETE FROM pawn_interest_payments WHERE id = :id`, { id: paymentId });

      if (voucherNo) {
        await conn.query(
          `DELETE FROM financial_ledger WHERE reference_no = :ref AND category = 'PAWN_INTEREST'`,
          { ref: voucherNo }
        );
      }

      const [remaining] = await conn.query<RowDataPacket[]>(
        `SELECT months_paid, days_paid, payment_date, id
         FROM pawn_interest_payments
         WHERE pawn_id = :pawn_id
         ORDER BY payment_date ASC, id ASC`,
        { pawn_id: pawnId }
      );

      let lastInterest = String(pawnRows[0].start_date).slice(0, 10);
      for (const p of remaining) {
        const months = Math.max(1, num(p.months_paid, Math.round(num(p.days_paid, 30) / 30) || 1));
        lastInterest = addMonthsISO(lastInterest, months);
      }
      const nextInterest = addMonthsISO(lastInterest, 1);
      const lossMonths = Math.max(1, num(pawnRows[0].loss_months, 3));
      const newDueDate = addMonthsISO(lastInterest, lossMonths);

      await conn.query(
        `UPDATE pawn_records SET
           interest_paid_kyat = GREATEST(0, interest_paid_kyat - :kyat),
           interest_paid_baht = GREATEST(0, interest_paid_baht - :baht),
           last_interest_date = :last_date,
           next_interest_date = :next_date,
           due_date = :due_date,
           accrued_interest = accrued_interest + :kyat
         WHERE id = :id`,
        {
          id: pawnId,
          kyat: interestKyat,
          baht: interestBaht,
          last_date: lastInterest,
          next_date: nextInterest,
          due_date: newDueDate,
        }
      );

      await conn.commit();
      return { id: String(paymentId) };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async assertPawnVnoUnique(
    conn: PoolConnection,
    vno: string | null | undefined,
    excludeId?: number
  ) {
    const trimmed = vno != null ? String(vno).trim() : '';
    if (!trimmed) return null;
    const [rows] = await conn.query<RowDataPacket[]>(
      excludeId != null
        ? `SELECT id, pawn_ticket_no FROM pawn_records WHERE vno = :vno AND id <> :id LIMIT 1`
        : `SELECT id, pawn_ticket_no FROM pawn_records WHERE vno = :vno LIMIT 1`,
      excludeId != null ? { vno: trimmed, id: excludeId } : { vno: trimmed }
    );
    if (rows[0]) {
      throw new HttpError(
        400,
        `VNO "${trimmed}" ရှိပြီးသားဖြစ်သည် (လက်မှတ် ${rows[0].pawn_ticket_no})`
      );
    }
    return trimmed;
  },

  async insertPawnOnConnection(conn: PoolConnection, data: Record<string, unknown>) {
    const customerId = parseOptionalId(data.customer_id);
    const w = (data.weight as Record<string, number>) || {};
    const startDate = String(data.start_date);
    const lossMonths = Math.max(1, num(data.loss_months, 3));
    const initialLastInterest =
      data.last_interest_date != null && String(data.last_interest_date).trim()
        ? String(data.last_interest_date).slice(0, 10)
        : startDate;
    const dueDate = addMonthsISO(initialLastInterest, lossMonths);
    const nextInterest = addMonthsISO(initialLastInterest, 1);

    const rawVno = data.vno != null ? String(data.vno).trim() : '';
    const vno = await this.assertPawnVnoUnique(conn, rawVno || null);

    const ticketNo = String(data.pawn_ticket_no || '').trim();
    if (!ticketNo) throw new HttpError(400, 'pawn_ticket_no လိုအပ်သည်');

    const [dupTicket] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM pawn_records WHERE pawn_ticket_no = :t LIMIT 1`,
      { t: ticketNo }
    );
    if (dupTicket[0]) {
      throw new HttpError(400, `ပေါင်လက်မှတ်နံပါတ် "${ticketNo}" ရှိပြီးသားဖြစ်သည်`);
    }

    const [result] = await conn.query<ResultSetHeader>(
      `INSERT INTO pawn_records (
        pawn_ticket_no, vno, customer_id, customer_name, customer_phone, item_name, item_type, gold_kind,
        weight_kyat, weight_pae, weight_yway, weight_grams, purity, evaluated_value,
        loan_amount, loan_amount_baht, monthly_interest_rate, loss_months, start_date, due_date,
        last_interest_date, next_interest_date, status, accrued_interest,
        notes, customer_signature, owner_signature
      ) VALUES (
        :pawn_ticket_no, :vno, :customer_id, :customer_name, :customer_phone, :item_name, :item_type, :gold_kind,
        :weight_kyat, :weight_pae, :weight_yway, :weight_grams, :purity, :evaluated_value,
        :loan_amount, :loan_amount_baht, :monthly_interest_rate, :loss_months, :start_date, :due_date,
        :last_interest_date, :next_interest_date, :status, :accrued_interest,
        :notes, :customer_signature, :owner_signature
      )`,
      {
        pawn_ticket_no: ticketNo,
        vno,
        customer_id: customerId,
        customer_name: data.customer_name,
        customer_phone: data.customer_phone,
        item_name: data.item_name,
        item_type: data.item_type != null ? String(data.item_type) : null,
        gold_kind: data.gold_kind != null ? String(data.gold_kind) : null,
        weight_kyat: num(w.kyat),
        weight_pae: num(w.pae),
        weight_yway: num(w.yway),
        weight_grams: num(data.weight_grams),
        purity: data.purity,
        evaluated_value: num(data.evaluated_value),
        loan_amount: num(data.loan_amount),
        loan_amount_baht: num(data.loan_amount_baht),
        monthly_interest_rate: num(data.monthly_interest_rate, 5),
        loss_months: lossMonths,
        start_date: startDate,
        due_date: dueDate,
        last_interest_date: initialLastInterest,
        next_interest_date: nextInterest,
        status: data.status ?? 'ACTIVE',
        accrued_interest: num(data.accrued_interest),
        notes: data.notes != null ? String(data.notes) : null,
        customer_signature:
          data.customer_signature != null ? String(data.customer_signature) : null,
        owner_signature: data.owner_signature != null ? String(data.owner_signature) : null,
      } as any
    );

    const loanMmk = num(data.loan_amount);
    const loanBaht = num(data.loan_amount_baht);
    let ledgerLoanAmount = loanMmk;
    if (ledgerLoanAmount <= 0 && loanBaht > 0) {
      const settings = await this.getShopSettings();
      ledgerLoanAmount = Math.round(loanBaht * (settings.baht_mmk_rate || 130));
    }

    await insertLedger(conn, {
      type: 'EXPENSE',
      category: 'PAWN_LOAN',
      amount: ledgerLoanAmount,
      description:
        loanMmk > 0
          ? `ပေါင်နှံပစ္စည်း ချေးငွေထုတ်ပေးခြင်း (${ticketNo} - ${data.customer_name})`
          : `ပေါင်နှံပစ္စည်း ချေးငွေထုတ်ပေးခြင်း (${loanBaht} ฿) (${ticketNo} - ${data.customer_name})`,
      reference_no: ticketNo,
      date: startDate,
    });

    return result.insertId;
  },

  async addPawn(data: Record<string, unknown>) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const insertId = await this.insertPawnOnConnection(conn, data);
      await conn.commit();
      const [rows] = await pool.query<RowDataPacket[]>(`SELECT * FROM pawn_records WHERE id = :id`, {
        id: insertId,
      });
      return mapPawn(rows[0]);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  /** All-or-nothing Excel/bulk import — any failure rolls back the whole batch. */
  async addPawnsBulk(items: Record<string, unknown>[]) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new HttpError(400, 'Import items မရှိပါ');
    }
    const pool = getPool();
    const conn = await pool.getConnection();
    const createdIds: number[] = [];
    try {
      await conn.beginTransaction();

      const seenVno = new Set<string>();
      const seenTicket = new Set<string>();
      for (let i = 0; i < items.length; i++) {
        const data = items[i];
        const vno = data.vno != null ? String(data.vno).trim() : '';
        const ticket = data.pawn_ticket_no != null ? String(data.pawn_ticket_no).trim() : '';
        if (vno) {
          if (seenVno.has(vno)) {
            throw new HttpError(400, `Row ${i + 1}: Excel ထဲ VNO "${vno}" ထပ်နေသည် — အားလုံး rollback`);
          }
          seenVno.add(vno);
        }
        if (ticket) {
          if (seenTicket.has(ticket)) {
            throw new HttpError(
              400,
              `Row ${i + 1}: Excel ထဲ လက်မှတ် "${ticket}" ထပ်နေသည် — အားလုံး rollback`
            );
          }
          seenTicket.add(ticket);
        }
        try {
          const id = await this.insertPawnOnConnection(conn, data);
          createdIds.push(id);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'insert failed';
          throw new HttpError(400, `Row ${i + 1}: ${msg} — အားလုံး rollback`);
        }
      }

      await conn.commit();
      if (!createdIds.length) return [];
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM pawn_records WHERE id IN (${createdIds.map(() => '?').join(',')}) ORDER BY id`,
        createdIds
      );
      return rows.map(mapPawn);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async payPawnInterest(id: string, data: Record<string, unknown>) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const pawnId = parseId(id);
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM pawn_records WHERE id = :id FOR UPDATE`,
        { id: pawnId }
      );
      if (!rows[0]) throw new HttpError(404, 'Pawn record not found');
      if (rows[0].status === 'REDEEMED' || rows[0].status === 'CONFISCATED') {
        throw new HttpError(400, 'Cannot pay interest on closed pawn');
      }

      const paymentDate = String(data.payment_date || new Date().toISOString().slice(0, 10));
      const monthsPaid = Math.max(1, num(data.months_paid, Math.round(num(data.days_paid, 30) / 30) || 1));
      const daysPaid = Math.max(1, num(data.days_paid, monthsPaid * 30));
      const interestKyat = num(data.interest_kyat);
      const interestBaht = num(data.interest_baht);
      const rate = num(data.interest_rate, num(rows[0].monthly_interest_rate, 5));
      const voucherNo =
        data.voucher_no != null
          ? String(data.voucher_no)
          : `INT-${paymentDate.replace(/-/g, '')}-${pawnId}`;

      // နောက်ဆုံးအတိုးရက် = ယခင် last_interest_date (သို့ start_date) + သွင်းရက်စာ လအရေအတွက်
      // စာချုပ်နောက်ဆုံးရက် = နောက်ဆုံးအတိုးရက် + အရှုံးလ (ရက်လွန်စာရင်းအတွက်)
      const prevLast = String(rows[0].last_interest_date || rows[0].start_date).slice(0, 10);
      const newLastInterest = addMonthsISO(prevLast, monthsPaid);
      const nextDate = addMonthsISO(newLastInterest, 1);
      const lossMonths = Math.max(1, num(rows[0].loss_months, 3));
      const newDueDate = addMonthsISO(newLastInterest, lossMonths);

      await conn.query<ResultSetHeader>(
        `INSERT INTO pawn_interest_payments (
          pawn_id, voucher_no, payment_date, months_paid, days_paid, interest_kyat, interest_baht, interest_rate,
          covered_until_date, notes
        ) VALUES (
          :pawn_id, :voucher_no, :payment_date, :months_paid, :days_paid, :interest_kyat, :interest_baht, :interest_rate,
          :covered_until_date, :notes
        )`,
        {
          pawn_id: pawnId,
          voucher_no: voucherNo,
          payment_date: paymentDate,
          months_paid: monthsPaid,
          days_paid: daysPaid,
          interest_kyat: interestKyat,
          interest_baht: interestBaht,
          interest_rate: rate,
          covered_until_date: newLastInterest,
          notes: data.notes != null ? String(data.notes) : null,
        }
      );

      await conn.query(
        `UPDATE pawn_records SET
           interest_paid_kyat = interest_paid_kyat + :kyat,
           interest_paid_baht = interest_paid_baht + :baht,
           last_interest_date = :last_date,
           next_interest_date = :next_date,
           due_date = :due_date,
           accrued_interest = GREATEST(0, accrued_interest - :kyat)
         WHERE id = :id`,
        {
          id: pawnId,
          kyat: interestKyat,
          baht: interestBaht,
          last_date: newLastInterest,
          next_date: nextDate,
          due_date: newDueDate,
        }
      );

      if (interestKyat > 0) {
        await insertLedger(conn, {
          type: 'INCOME',
          category: 'PAWN_INTEREST',
          amount: interestKyat,
          description: `အပေါင်အတိုးသွင်း (${rows[0].pawn_ticket_no} - ${rows[0].customer_name})`,
          reference_no: voucherNo,
          date: paymentDate,
        });
      } else if (interestBaht > 0) {
        const settings = await this.getShopSettings();
        const interestConvertedMmk = Math.round(interestBaht * (settings.baht_mmk_rate || 130));
        await insertLedger(conn, {
          type: 'INCOME',
          category: 'PAWN_INTEREST',
          amount: interestConvertedMmk,
          description: `အပေါင်အတိုးသွင်း (${interestBaht} ฿) (${rows[0].pawn_ticket_no} - ${rows[0].customer_name})`,
          reference_no: voucherNo,
          date: paymentDate,
        });
      }

      await conn.commit();
      const [payments] = await pool.query<RowDataPacket[]>(
        `SELECT p.*,
                p.covered_until_date AS payment_last_interest_date,
                r.customer_name, r.customer_phone, r.item_name, r.item_type, r.gold_kind, r.purity,
                r.weight_kyat, r.weight_pae, r.weight_yway, r.weight_grams,
                r.loan_amount, r.loan_amount_baht,
                r.next_interest_date,
                r.vno, r.pawn_ticket_no, r.due_date
         FROM pawn_interest_payments p
         LEFT JOIN pawn_records r ON r.id = p.pawn_id
         WHERE p.pawn_id = :id
         ORDER BY p.id DESC LIMIT 1`,
        { id: pawnId }
      );
      return mapPawnInterest(payments[0]);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async redeemPawn(id: string, settlementAmount: number, extra: Record<string, unknown> = {}) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const pawnId = parseId(id);
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM pawn_records WHERE id = :id FOR UPDATE`,
        { id: pawnId }
      );
      if (!rows[0]) throw new HttpError(404, 'Pawn record not found');

      const redeemDate = String(extra.redeem_date || new Date().toISOString().slice(0, 10));
      const totalKyat = num(extra.redeem_total_kyat, settlementAmount);
      const totalBaht = num(extra.redeem_total_baht);
      // Store months + leftover days separately (not derived by converting days↔months)
      const redeemMonths = Math.max(0, num(extra.redeem_months));
      const redeemDays = Math.max(0, num(extra.redeem_days));
      const monthsFinal =
        redeemMonths > 0 || redeemDays > 0
          ? redeemMonths
          : Math.max(1, num(extra.redeem_months, 1));
      const daysFinal =
        redeemMonths > 0 || redeemDays > 0
          ? redeemDays
          : Math.max(1, num(extra.redeem_days, 30));

      await conn.query(
        `UPDATE pawn_records SET
           status = 'REDEEMED',
           redeem_date = :redeem_date,
           redeem_months = :redeem_months,
           redeem_days = :redeem_days,
           redeem_interest_kyat = :redeem_interest_kyat,
           redeem_interest_baht = :redeem_interest_baht,
           discount_kyat = :discount_kyat,
           discount_baht = :discount_baht,
           redeem_total_kyat = :redeem_total_kyat,
           redeem_total_baht = :redeem_total_baht,
           notes = COALESCE(:notes, notes),
           accrued_interest = :redeem_interest_kyat
         WHERE id = :id`,
        {
          id: pawnId,
          redeem_date: redeemDate,
          redeem_months: monthsFinal,
          redeem_days: daysFinal,
          redeem_interest_kyat: num(extra.redeem_interest_kyat),
          redeem_interest_baht: num(extra.redeem_interest_baht),
          discount_kyat: num(extra.discount_kyat),
          discount_baht: num(extra.discount_baht),
          redeem_total_kyat: totalKyat,
          redeem_total_baht: totalBaht,
          notes: extra.notes != null ? String(extra.notes) : null,
        }
      );

      let ledgerRedeemAmount = totalKyat;
      if (ledgerRedeemAmount <= 0 && totalBaht > 0) {
        const settings = await this.getShopSettings();
        ledgerRedeemAmount = Math.round(totalBaht * (settings.baht_mmk_rate || 130));
      }

      await insertLedger(conn, {
        type: 'INCOME',
        category: 'PAWN_INTEREST',
        amount: ledgerRedeemAmount,
        description:
          totalKyat > 0
            ? `ပေါင်နှံပစ္စည်း လာရောက်ရွေးယူငွေ (${rows[0].pawn_ticket_no} - ${rows[0].customer_name})`
            : `ပေါင်နှံပစ္စည်း လာရောက်ရွေးယူငွေ (${totalBaht} ฿) (${rows[0].pawn_ticket_no} - ${rows[0].customer_name})`,
        reference_no: rows[0].pawn_ticket_no,
        date: redeemDate,
      });

      await conn.commit();
      const [updated] = await pool.query<RowDataPacket[]>(`SELECT * FROM pawn_records WHERE id = :id`, {
        id: pawnId,
      });
      return mapPawn(updated[0]);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async deletePawnRedeem(id: string) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const pawnId = parseId(id);
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM pawn_records WHERE id = :id FOR UPDATE`,
        { id: pawnId }
      );
      if (!rows[0]) throw new HttpError(404, 'Pawn record not found');
      if (String(rows[0].status) !== 'REDEEMED') {
        throw new HttpError(400, 'Pawn is not redeemed');
      }

      const ticketNo = String(rows[0].pawn_ticket_no || '');
      if (ticketNo) {
        await conn.query(
          `DELETE FROM financial_ledger
           WHERE reference_no = :ref
             AND category = 'PAWN_INTEREST'
             AND description LIKE :desc`,
          { ref: ticketNo, desc: '%လာရောက်ရွေးယူ%' }
        );
      }

      await conn.query(
        `UPDATE pawn_records SET
           status = CASE
             WHEN due_date IS NOT NULL AND due_date < CURDATE() THEN 'OVERDUE'
             ELSE 'ACTIVE'
           END,
           redeem_date = NULL,
           redeem_months = NULL,
           redeem_days = NULL,
           redeem_interest_kyat = NULL,
           redeem_interest_baht = NULL,
           discount_kyat = NULL,
           discount_baht = NULL,
           redeem_total_kyat = NULL,
           redeem_total_baht = NULL
         WHERE id = :id`,
        { id: pawnId }
      );

      await conn.commit();
      return { id: String(pawnId) };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async confiscatePawn(id: string, notes?: string) {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const pawnId = parseId(id);
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM pawn_records WHERE id = :id FOR UPDATE`,
        { id: pawnId }
      );
      if (!rows[0]) throw new HttpError(404, 'Pawn record not found');
      if (rows[0].status === 'REDEEMED') {
        throw new HttpError(400, 'Cannot confiscate an already redeemed pawn');
      }
      if (rows[0].status === 'CONFISCATED') {
        throw new HttpError(400, 'Pawn is already confiscated');
      }

      const today = new Date().toISOString().slice(0, 10);
      const confiscateNote = `[ပေါင်ရှုံး ${today}] ${notes || ''}`.trim();
      const newNotes = rows[0].notes ? `${rows[0].notes}\n${confiscateNote}` : confiscateNote;

      await conn.query(
        `UPDATE pawn_records SET
           status = 'CONFISCATED',
           notes = :notes
         WHERE id = :id`,
        { id: pawnId, notes: newNotes }
      );

      await conn.commit();
      const [updated] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM pawn_records WHERE id = :id`,
        { id: pawnId }
      );
      return mapPawn(updated[0]);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async listLedger() {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM financial_ledger ORDER BY id DESC`
    );
    return rows.map(mapLedger);
  },

  async addLedgerEntry(data: Record<string, unknown>) {
    const [result] = await getPool().query<ResultSetHeader>(
      `INSERT INTO financial_ledger (type, category, amount, description, reference_no, date, entry_source)
       VALUES (:type, :category, :amount, :description, :reference_no, :date, 'MANUAL')`,
      {
        type: data.type,
        category: data.category,
        amount: num(data.amount),
        description: data.description,
        reference_no: data.reference_no ?? null,
        date: data.date,
      } as any
    );
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM financial_ledger WHERE id = :id`,
      { id: result.insertId }
    );
    return mapLedger(rows[0]);
  },

  async updateLedgerEntry(id: string, data: Record<string, unknown>) {
    const ledgerId = parseId(id);
    const [existing] = await getPool().query<RowDataPacket[]>(
      `SELECT id FROM financial_ledger WHERE id = :id`,
      { id: ledgerId }
    );
    if (!existing[0]) throw new HttpError(404, 'Ledger entry not found');

    const allowed = ['type', 'category', 'amount', 'description', 'reference_no', 'date'] as const;
    const sets: string[] = [];
    const params: Record<string, unknown> = { id: ledgerId };
    for (const key of allowed) {
      if (data[key] !== undefined) {
        sets.push(`\`${key}\` = :${key}`);
        params[key] = key === 'amount' ? num(data[key]) : data[key];
      }
    }
    if (!sets.length) throw new HttpError(400, 'No fields to update');
    await getPool().query(`UPDATE financial_ledger SET ${sets.join(', ')} WHERE id = :id`, params as any);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM financial_ledger WHERE id = :id`,
      { id: ledgerId }
    );
    return mapLedger(rows[0]);
  },

  async deleteLedgerEntry(id: string) {
    const ledgerId = parseId(id);
    const [result] = await getPool().query<ResultSetHeader>(
      `DELETE FROM financial_ledger WHERE id = :id`,
      { id: ledgerId }
    );
    if (!result.affectedRows) throw new HttpError(404, 'Ledger entry not found');
  },

  async reportSummary() {
    const [customers, inventory, transactions, orders, pawns] = await Promise.all([
      this.listCustomers(),
      this.listInventory(),
      this.listTransactions(),
      this.listOrders(),
      this.listPawns(),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    const todaySales = transactions.filter(
      (t) => t.transaction_type === 'SALE' && String(t.created_at).slice(0, 10) === today
    );
    const todayPurchases = transactions.filter(
      (t) => t.transaction_type === 'PURCHASE' && String(t.created_at).slice(0, 10) === today
    );
    const inStock = inventory.filter((i) => i.status === 'IN_STOCK');
    const customersWithBalance = customers.filter((c) => c.outstanding_balance > 0);
    const openOrders = orders.filter((o) => o.status === 'PENDING' || o.status === 'IN_PRODUCTION');
    const activePawns = pawns.filter((p) => p.status === 'ACTIVE' || p.status === 'OVERDUE');
    const pawnLoanTotalMmk = activePawns.reduce((s, p) => s + (p.loan_amount || 0), 0);

    return {
      generated_at: new Date().toISOString(),
      today_sales: {
        count: todaySales.length,
        total: todaySales.reduce((s, t) => s + t.paid_amount, 0),
      },
      today_purchases: {
        count: todayPurchases.length,
        total: todayPurchases.reduce((s, t) => s + t.paid_amount, 0),
      },
      stock: {
        count: inStock.length,
        estimated_value: inStock.reduce((s, i) => s + (i.selling_price_estimated || 0), 0),
      },
      open_orders: openOrders.length,
      active_pawns: activePawns.length,
      pawn_loan_total_mmk: pawnLoanTotalMmk,
      customers_with_balance: customersWithBalance.length,
      customer_balance_total: customersWithBalance.reduce((s, c) => s + c.outstanding_balance, 0),
    };
  },

  /**
   * Detailed cashflow report from financial_ledger
   * (all system income/expense categories including pawn).
   */
  async reportFinancial(from?: string, to?: string) {
    const today = new Date().toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 7)}-01`;
    const fromDate = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : monthStart;
    const toDate = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : today;

    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM financial_ledger
       WHERE date >= :fromDate AND date <= :toDate
       ORDER BY date ASC, id ASC`,
      { fromDate, toDate }
    );

    const entries = rows.map(mapLedger);

    const byCatMap = new Map<string, { category: string; type: string; count: number; total: number }>();
    let income = 0;
    let expense = 0;
    for (const e of entries) {
      const key = `${e.type}|${e.category}`;
      const prev = byCatMap.get(key) || {
        category: String(e.category),
        type: String(e.type),
        count: 0,
        total: 0,
      };
      prev.count += 1;
      prev.total += Number(e.amount) || 0;
      byCatMap.set(key, prev);
      if (e.type === 'INCOME') income += Number(e.amount) || 0;
      else expense += Number(e.amount) || 0;
    }

    const by_category = Array.from(byCatMap.values()).sort((a, b) => {
      if (a.type !== b.type) return a.type === 'INCOME' ? -1 : 1;
      return b.total - a.total;
    });

    return {
      from: fromDate,
      to: toDate,
      entries,
      by_category,
      totals: {
        income,
        expense,
        net: income - expense,
      },
    };
  },

  /**
   * Monthly sales ranking — best / least sold product groups.
   * Myanmar: category + purity · Thai: gram + category
   * Sources: SALE lines + EXCHANGE NEW_ITEM lines
   */
  async reportSalesPerformance(month?: string) {
    const today = new Date().toISOString().slice(0, 10);
    const ym =
      month && /^\d{4}-\d{2}$/.test(month) ? month : today.slice(0, 7);
    const fromDate = `${ym}-01`;
    const lastDay = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
    const toDate = `${ym}-${String(lastDay).padStart(2, '0')}`;

    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT
          ti.item_type,
          ti.purity,
          ti.category,
          ti.thai_weight_unit,
          ti.subtotal,
          ti.net_weight_kyat,
          ti.net_weight_pae,
          ti.net_weight_yway
       FROM transaction_items ti
       INNER JOIN transactions t ON t.id = ti.transaction_id
       WHERE DATE(t.created_at) >= :fromDate
         AND DATE(t.created_at) <= :toDate
         AND (
           t.transaction_type = 'SALE'
           OR (
             t.transaction_type = 'EXCHANGE'
             AND (ti.line_role IS NULL OR ti.line_role = '' OR ti.line_role = 'NEW_ITEM')
           )
         )`,
      { fromDate, toDate }
    );

    type MmKey = string;
    type ThaiKey = string;
    const mmMap = new Map<
      MmKey,
      { category: string; purity: string; qty: number; total_amount: number }
    >();
    const thaiMap = new Map<
      ThaiKey,
      { category: string; grams: number; qty: number; total_amount: number }
    >();

    for (const r of rows) {
      const itemType = String(r.item_type || '');
      const purity = String(r.purity || '');
      const isThai = isThaiPurityCode(purity, itemType);
      const category = String(r.category || 'OTHER') || 'OTHER';
      const amount = num(r.subtotal);
      if (isThai) {
        const grams = Number(Number(r.thai_weight_unit || 0).toFixed(2));
        const key = `${category}|${grams}`;
        const prev = thaiMap.get(key) || { category, grams, qty: 0, total_amount: 0 };
        prev.qty += 1;
        prev.total_amount += amount;
        thaiMap.set(key, prev);
      } else {
        const key = `${category}|${purity}`;
        const prev = mmMap.get(key) || { category, purity, qty: 0, total_amount: 0 };
        prev.qty += 1;
        prev.total_amount += amount;
        mmMap.set(key, prev);
      }
    }

    const sortBest = <T extends { qty: number; total_amount: number }>(a: T, b: T) =>
      b.qty - a.qty || b.total_amount - a.total_amount;
    const sortLeast = <T extends { qty: number; total_amount: number }>(a: T, b: T) =>
      a.qty - b.qty || a.total_amount - b.total_amount;

    const mmAll = Array.from(mmMap.values());
    const thaiAll = Array.from(thaiMap.values());
    const LIMIT = 10;

    return {
      month: ym,
      from: fromDate,
      to: toDate,
      myanmar: {
        best: [...mmAll].sort(sortBest).slice(0, LIMIT),
        least: [...mmAll].sort(sortLeast).slice(0, LIMIT),
        total_groups: mmAll.length,
        total_qty: mmAll.reduce((s, r) => s + r.qty, 0),
        total_amount: mmAll.reduce((s, r) => s + r.total_amount, 0),
      },
      thai: {
        best: [...thaiAll].sort(sortBest).slice(0, LIMIT),
        least: [...thaiAll].sort(sortLeast).slice(0, LIMIT),
        total_groups: thaiAll.length,
        total_qty: thaiAll.reduce((s, r) => s + r.qty, 0),
        total_amount: thaiAll.reduce((s, r) => s + r.total_amount, 0),
      },
    };
  },

  async resetDemoData() {
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      for (const table of [
        'customer_tracking',
        'credit_debt_payments',
        'credit_debts',
        'financial_ledger',
        'pawn_records',
        'goldsmith_jobs',
        'orders',
        'transaction_items',
        'transactions',
        'inventory_items',
        'customers',
        'daily_gold_prices',
        'staff_users',
        'role_permissions',
        'permission_modules',
        'master_categories',
      ]) {
        await conn.query(`TRUNCATE TABLE \`${table}\``);
      }
      await conn.query('SET FOREIGN_KEY_CHECKS = 1');
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    const { seedDatabase } = await import('../db/seed.js');
    const { ensureMasterAndPermissions } = await import('../db/masterSeed.js');
    await seedDatabase(pool);
    await ensureMasterAndPermissions(pool);
    return this.getBootstrap();
  },

  async listCreditDebts(filter?: Record<string, unknown>) {
    let sql = `SELECT * FROM credit_debts`;
    const wheres: string[] = [];
    const params: Record<string, unknown> = {};

    if (filter?.type) {
      wheres.push(`type = :type`);
      params.type = String(filter.type).toUpperCase();
    }
    if (filter?.asset_type) {
      wheres.push(`asset_type = :asset_type`);
      params.asset_type = String(filter.asset_type).toUpperCase();
    }
    if (filter?.status) {
      wheres.push(`status = :status`);
      params.status = String(filter.status).toUpperCase();
    }
    if (filter?.customer_id) {
      wheres.push(`customer_id = :customer_id`);
      params.customer_id = parseId(filter.customer_id as string);
    }
    if (filter?.dateFrom) {
      wheres.push(`date >= :dateFrom`);
      params.dateFrom = String(filter.dateFrom).slice(0, 10);
    }
    if (filter?.dateTo) {
      wheres.push(`date <= :dateTo`);
      params.dateTo = String(filter.dateTo).slice(0, 10);
    }
    if (filter?.search) {
      wheres.push(`(person_name LIKE :search OR phone LIKE :search OR debt_no LIKE :search OR notes LIKE :search)`);
      params.search = `%${String(filter.search).trim()}%`;
    }

    if (wheres.length > 0) {
      sql += ` WHERE ${wheres.join(' AND ')}`;
    }
    sql += ` ORDER BY date DESC, id DESC`;

    const [rows] = await getPool().query<RowDataPacket[]>(sql, params as any);
    if (rows.length === 0) return [];

    const ids = rows.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(',');
    const [paymentRows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM credit_debt_payments WHERE credit_debt_id IN (${placeholders}) ORDER BY payment_date ASC, id ASC`,
      ids
    );

    const paymentMap = new Map<number, ReturnType<typeof mapCreditDebtPayment>[]>();
    for (const p of paymentRows) {
      const debtId = Number(p.credit_debt_id);
      if (!paymentMap.has(debtId)) paymentMap.set(debtId, []);
      paymentMap.get(debtId)!.push(mapCreditDebtPayment(p));
    }

    return rows.map((r) => mapCreditDebt(r, paymentMap.get(Number(r.id))));
  },

  async getCreditDebt(id: string) {
    const debtId = parseId(id);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM credit_debts WHERE id = :id`,
      { id: debtId }
    );
    if (!rows[0]) throw new HttpError(404, 'Credit/Debt record not found');
    const [paymentRows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM credit_debt_payments WHERE credit_debt_id = :id ORDER BY payment_date ASC, id ASC`,
      { id: debtId }
    );
    return mapCreditDebt(rows[0], paymentRows.map(mapCreditDebtPayment));
  },

  async createCreditDebt(data: Record<string, unknown>) {
    const debtNo = data.debt_no
      ? String(data.debt_no).trim()
      : `CD-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

    const type = String(data.type || 'RECEIVABLE').toUpperCase() as 'PAYABLE' | 'RECEIVABLE';
    const assetType = String(data.asset_type || 'MONEY').toUpperCase() as 'MONEY' | 'GOLD';
    const personName = String(data.person_name || '').trim();
    if (!personName) throw new HttpError(400, 'Person name is required');

    const customerId = data.customer_id ? parseOptionalId(data.customer_id as string) : null;
    const phone = data.phone ? String(data.phone).trim() : null;
    const address = data.address ? String(data.address).trim() : null;
    const date = data.date ? String(data.date).slice(0, 10) : new Date().toISOString().slice(0, 10);
    const dueDate = data.due_date ? String(data.due_date).slice(0, 10) : null;
    const notes = data.notes ? String(data.notes).trim() : null;
    const goldQuality = data.gold_quality ? String(data.gold_quality).trim() : null;

    let totalAmount = 0;
    let paidAmount = 0;
    let remainingAmount = 0;
    let totalGoldK = 0;
    let totalGoldP = 0;
    let totalGoldY = 0;
    let paidGoldK = 0;
    let paidGoldP = 0;
    let paidGoldY = 0;
    let remGoldK = 0;
    let remGoldP = 0;
    let remGoldY = 0;
    let status: 'PENDING' | 'PARTIAL' | 'SETTLED' | 'CANCELLED' = 'PENDING';

    if (assetType === 'MONEY') {
      totalAmount = num(data.total_amount);
      paidAmount = num(data.paid_amount || 0);
      remainingAmount = Math.max(0, totalAmount - paidAmount);
      if (data.status) {
        status = String(data.status).toUpperCase() as any;
      } else if (totalAmount > 0 && remainingAmount <= 0) {
        status = 'SETTLED';
      } else if (paidAmount > 0) {
        status = 'PARTIAL';
      } else {
        status = 'PENDING';
      }
    } else {
      totalGoldK = num(data.total_gold_k);
      totalGoldP = num(data.total_gold_p);
      totalGoldY = num(data.total_gold_y);
      paidGoldK = num(data.paid_gold_k || 0);
      paidGoldP = num(data.paid_gold_p || 0);
      paidGoldY = num(data.paid_gold_y || 0);

      const totYway = kpyToYway(totalGoldK, totalGoldP, totalGoldY);
      const pdYway = kpyToYway(paidGoldK, paidGoldP, paidGoldY);
      const rmYway = Math.max(0, totYway - pdYway);
      const remKpy = ywayToKpy(rmYway);
      remGoldK = remKpy.kyat;
      remGoldP = remKpy.pae;
      remGoldY = remKpy.yway;

      if (data.status) {
        status = String(data.status).toUpperCase() as any;
      } else if (totYway > 0 && rmYway <= 0) {
        status = 'SETTLED';
      } else if (pdYway > 0) {
        status = 'PARTIAL';
      } else {
        status = 'PENDING';
      }
    }

    const [res] = await getPool().query<ResultSetHeader>(
      `INSERT INTO credit_debts (
        debt_no, type, asset_type, person_name, phone, customer_id, address,
        total_amount, paid_amount, remaining_amount,
        total_gold_k, total_gold_p, total_gold_y,
        paid_gold_k, paid_gold_p, paid_gold_y,
        remaining_gold_k, remaining_gold_p, remaining_gold_y,
        gold_quality, date, due_date, status, notes
      ) VALUES (
        :debt_no, :type, :asset_type, :person_name, :phone, :customer_id, :address,
        :total_amount, :paid_amount, :remaining_amount,
        :total_gold_k, :total_gold_p, :total_gold_y,
        :paid_gold_k, :paid_gold_p, :paid_gold_y,
        :remaining_gold_k, :remaining_gold_p, :remaining_gold_y,
        :gold_quality, :date, :due_date, :status, :notes
      )`,
      {
        debt_no: debtNo,
        type,
        asset_type: assetType,
        person_name: personName,
        phone,
        customer_id: customerId,
        address,
        total_amount: totalAmount,
        paid_amount: paidAmount,
        remaining_amount: remainingAmount,
        total_gold_k: totalGoldK,
        total_gold_p: totalGoldP,
        total_gold_y: totalGoldY,
        paid_gold_k: paidGoldK,
        paid_gold_p: paidGoldP,
        paid_gold_y: paidGoldY,
        remaining_gold_k: remGoldK,
        remaining_gold_p: remGoldP,
        remaining_gold_y: remGoldY,
        gold_quality: goldQuality,
        date,
        due_date: dueDate,
        status,
        notes,
      }
    );

    // Initial money payment at create → cash ledger
    if (assetType === 'MONEY' && paidAmount > 0) {
      const pool = getPool();
      const conn = await pool.getConnection();
      try {
        await insertLedger(conn, {
          type: type === 'RECEIVABLE' ? 'INCOME' : 'EXPENSE',
          category: type === 'RECEIVABLE' ? 'CREDIT_IN' : 'CREDIT_OUT',
          amount: paidAmount,
          description:
            type === 'RECEIVABLE'
              ? `အကြွေးရရန် လက်ခံငွေ ${debtNo} (${personName})`
              : `အကြွေးပေးရန် ပေးချေငွေ ${debtNo} (${personName})`,
          reference_no: `${debtNo}-INIT`,
          date,
        });
      } finally {
        conn.release();
      }
    }

    return this.getCreditDebt(strId(res.insertId));
  },

  async updateCreditDebt(id: string, data: Record<string, unknown>) {
    const debtId = parseId(id);
    const existing = await this.getCreditDebt(id);

    const type = data.type ? (String(data.type).toUpperCase() as 'PAYABLE' | 'RECEIVABLE') : existing.type;
    const assetType = data.asset_type ? (String(data.asset_type).toUpperCase() as 'MONEY' | 'GOLD') : existing.asset_type;
    const personName = data.person_name !== undefined ? String(data.person_name).trim() : existing.person_name;
    const phone = data.phone !== undefined ? (data.phone ? String(data.phone).trim() : null) : existing.phone || null;
    const customerId = data.customer_id !== undefined ? (data.customer_id ? parseOptionalId(data.customer_id as string) : null) : (existing.customer_id ? parseId(existing.customer_id) : null);
    const address = data.address !== undefined ? (data.address ? String(data.address).trim() : null) : existing.address || null;
    const date = data.date !== undefined ? String(data.date).slice(0, 10) : existing.date;
    const dueDate = data.due_date !== undefined ? (data.due_date ? String(data.due_date).slice(0, 10) : null) : existing.due_date || null;
    const notes = data.notes !== undefined ? (data.notes ? String(data.notes).trim() : null) : existing.notes || null;
    const goldQuality = data.gold_quality !== undefined ? (data.gold_quality ? String(data.gold_quality).trim() : null) : existing.gold_quality || null;

    let totalAmount = existing.total_amount;
    let paidAmount = existing.paid_amount;
    let remainingAmount = existing.remaining_amount;
    let totalGoldK = existing.total_gold_k;
    let totalGoldP = existing.total_gold_p;
    let totalGoldY = existing.total_gold_y;
    let paidGoldK = existing.paid_gold_k;
    let paidGoldP = existing.paid_gold_p;
    let paidGoldY = existing.paid_gold_y;
    let remGoldK = existing.remaining_gold_k;
    let remGoldP = existing.remaining_gold_p;
    let remGoldY = existing.remaining_gold_y;
    let status = existing.status;

    if (assetType === 'MONEY') {
      if (data.total_amount !== undefined) totalAmount = num(data.total_amount);
      if (data.paid_amount !== undefined) paidAmount = num(data.paid_amount);
      remainingAmount = Math.max(0, totalAmount - paidAmount);
      if (data.status) {
        status = String(data.status).toUpperCase() as any;
      } else if (totalAmount > 0 && remainingAmount <= 0) {
        status = 'SETTLED';
      } else if (paidAmount > 0) {
        status = 'PARTIAL';
      } else {
        status = 'PENDING';
      }
    } else {
      if (data.total_gold_k !== undefined) totalGoldK = num(data.total_gold_k);
      if (data.total_gold_p !== undefined) totalGoldP = num(data.total_gold_p);
      if (data.total_gold_y !== undefined) totalGoldY = num(data.total_gold_y);
      if (data.paid_gold_k !== undefined) paidGoldK = num(data.paid_gold_k);
      if (data.paid_gold_p !== undefined) paidGoldP = num(data.paid_gold_p);
      if (data.paid_gold_y !== undefined) paidGoldY = num(data.paid_gold_y);

      const totYway = kpyToYway(totalGoldK, totalGoldP, totalGoldY);
      const pdYway = kpyToYway(paidGoldK, paidGoldP, paidGoldY);
      const rmYway = Math.max(0, totYway - pdYway);
      const remKpy = ywayToKpy(rmYway);
      remGoldK = remKpy.kyat;
      remGoldP = remKpy.pae;
      remGoldY = remKpy.yway;

      if (data.status) {
        status = String(data.status).toUpperCase() as any;
      } else if (totYway > 0 && rmYway <= 0) {
        status = 'SETTLED';
      } else if (pdYway > 0) {
        status = 'PARTIAL';
      } else {
        status = 'PENDING';
      }
    }

    await getPool().query(
      `UPDATE credit_debts SET
        type = :type,
        asset_type = :asset_type,
        person_name = :person_name,
        phone = :phone,
        customer_id = :customer_id,
        address = :address,
        total_amount = :total_amount,
        paid_amount = :paid_amount,
        remaining_amount = :remaining_amount,
        total_gold_k = :total_gold_k,
        total_gold_p = :total_gold_p,
        total_gold_y = :total_gold_y,
        paid_gold_k = :paid_gold_k,
        paid_gold_p = :paid_gold_p,
        paid_gold_y = :paid_gold_y,
        remaining_gold_k = :remaining_gold_k,
        remaining_gold_p = :remaining_gold_p,
        remaining_gold_y = :remaining_gold_y,
        gold_quality = :gold_quality,
        date = :date,
        due_date = :due_date,
        status = :status,
        notes = :notes
      WHERE id = :id`,
      {
        id: debtId,
        type,
        asset_type: assetType,
        person_name: personName,
        phone,
        customer_id: customerId,
        address,
        total_amount: totalAmount,
        paid_amount: paidAmount,
        remaining_amount: remainingAmount,
        total_gold_k: totalGoldK,
        total_gold_p: totalGoldP,
        total_gold_y: totalGoldY,
        paid_gold_k: paidGoldK,
        paid_gold_p: paidGoldP,
        paid_gold_y: paidGoldY,
        remaining_gold_k: remGoldK,
        remaining_gold_p: remGoldP,
        remaining_gold_y: remGoldY,
        gold_quality: goldQuality,
        date,
        due_date: dueDate,
        status,
        notes,
      }
    );

    return this.getCreditDebt(id);
  },

  async deleteCreditDebt(id: string) {
    const debtId = parseId(id);
    const existing = await this.getCreditDebt(id);
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [payRows] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM credit_debt_payments WHERE credit_debt_id = :id`,
        { id: debtId }
      );
      for (const p of payRows) {
        await conn.query(`DELETE FROM financial_ledger WHERE reference_no = :ref`, {
          ref: `CDPAY-${p.id}`,
        });
      }
      await conn.query(`DELETE FROM financial_ledger WHERE reference_no = :ref`, {
        ref: `${existing.debt_no}-INIT`,
      });
      await conn.query(`DELETE FROM credit_debts WHERE id = :id`, { id: debtId });
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  },

  async addCreditDebtPayment(id: string, data: Record<string, unknown>) {
    const debtId = parseId(id);
    const existing = await this.getCreditDebt(id);

    const paymentDate = data.payment_date ? String(data.payment_date).slice(0, 10) : new Date().toISOString().slice(0, 10);
    const paymentMethod = data.payment_method ? String(data.payment_method) : (existing.asset_type === 'GOLD' ? 'GOLD' : 'CASH');
    const notes = data.notes ? String(data.notes).trim() : null;

    const amount = num(data.amount || 0);
    const goldK = num(data.gold_k || 0);
    const goldP = num(data.gold_p || 0);
    const goldY = num(data.gold_y || 0);

    const pool = getPool();
    const conn = await pool.getConnection();
    let paymentInsertId = 0;
    try {
      await conn.beginTransaction();
      const [payRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO credit_debt_payments (credit_debt_id, payment_date, amount, gold_k, gold_p, gold_y, payment_method, notes)
         VALUES (:debtId, :paymentDate, :amount, :goldK, :goldP, :goldY, :paymentMethod, :notes)`,
        { debtId, paymentDate, amount, goldK, goldP, goldY, paymentMethod, notes }
      );
      paymentInsertId = payRes.insertId;

      // Money settlement cashflow → financial ledger
      if (existing.asset_type === 'MONEY' && amount > 0) {
        await insertLedger(conn, {
          type: existing.type === 'RECEIVABLE' ? 'INCOME' : 'EXPENSE',
          category: existing.type === 'RECEIVABLE' ? 'CREDIT_IN' : 'CREDIT_OUT',
          amount,
          description:
            existing.type === 'RECEIVABLE'
              ? `အကြွေးရရန် လက်ခံငွေ ${existing.debt_no} (${existing.person_name})`
              : `အကြွေးပေးရန် ပေးချေငွေ ${existing.debt_no} (${existing.person_name})`,
          reference_no: `CDPAY-${paymentInsertId}`,
          date: paymentDate,
        });
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    // Sum all payments for this debt
    const [allPayments] = await getPool().query<RowDataPacket[]>(
      `SELECT SUM(amount) AS sum_amount, SUM(gold_k) AS sum_k, SUM(gold_p) AS sum_p, SUM(gold_y) AS sum_y
       FROM credit_debt_payments WHERE credit_debt_id = :debtId`,
      { debtId }
    );

    const sumAmt = num(allPayments[0]?.sum_amount || 0);
    const sumK = num(allPayments[0]?.sum_k || 0);
    const sumP = num(allPayments[0]?.sum_p || 0);
    const sumY = num(allPayments[0]?.sum_y || 0);

    let status = existing.status;
    let remAmt = existing.remaining_amount;
    let remK = existing.remaining_gold_k;
    let remP = existing.remaining_gold_p;
    let remY = existing.remaining_gold_y;

    if (existing.asset_type === 'MONEY') {
      remAmt = Math.max(0, existing.total_amount - sumAmt);
      if (remAmt <= 0 && existing.total_amount > 0) status = 'SETTLED';
      else if (sumAmt > 0) status = 'PARTIAL';
      else status = 'PENDING';

      await getPool().query(
        `UPDATE credit_debts SET paid_amount = :sumAmt, remaining_amount = :remAmt, status = :status WHERE id = :debtId`,
        { sumAmt, remAmt, status, debtId }
      );
    } else {
      const totYway = kpyToYway(existing.total_gold_k, existing.total_gold_p, existing.total_gold_y);
      const pdYway = kpyToYway(sumK, sumP, sumY);
      const rmYway = Math.max(0, totYway - pdYway);
      const remKpy = ywayToKpy(rmYway);
      remK = remKpy.kyat;
      remP = remKpy.pae;
      remY = remKpy.yway;

      if (rmYway <= 0 && totYway > 0) status = 'SETTLED';
      else if (pdYway > 0) status = 'PARTIAL';
      else status = 'PENDING';

      const pdKpy = ywayToKpy(pdYway);
      await getPool().query(
        `UPDATE credit_debts SET
          paid_gold_k = :pk, paid_gold_p = :pp, paid_gold_y = :py,
          remaining_gold_k = :rk, remaining_gold_p = :rp, remaining_gold_y = :ry,
          status = :status
        WHERE id = :debtId`,
        {
          pk: pdKpy.kyat,
          pp: pdKpy.pae,
          py: pdKpy.yway,
          rk: remK,
          rp: remP,
          ry: remY,
          status,
          debtId,
        }
      );
    }

    return this.getCreditDebt(id);
  },

  async deleteCreditDebtPayment(id: string, paymentId: string) {
    const debtId = parseId(id);
    const pId = parseId(paymentId);
    const pool = getPool();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(`DELETE FROM financial_ledger WHERE reference_no = :ref`, {
        ref: `CDPAY-${pId}`,
      });
      await conn.query(`DELETE FROM credit_debt_payments WHERE id = :pId AND credit_debt_id = :debtId`, {
        pId,
        debtId,
      });
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    const existing = await this.getCreditDebt(id);

    // Sum all payments for this debt
    const [allPayments] = await getPool().query<RowDataPacket[]>(
      `SELECT SUM(amount) AS sum_amount, SUM(gold_k) AS sum_k, SUM(gold_p) AS sum_p, SUM(gold_y) AS sum_y
       FROM credit_debt_payments WHERE credit_debt_id = :debtId`,
      { debtId }
    );

    const sumAmt = num(allPayments[0]?.sum_amount || 0);
    const sumK = num(allPayments[0]?.sum_k || 0);
    const sumP = num(allPayments[0]?.sum_p || 0);
    const sumY = num(allPayments[0]?.sum_y || 0);

    let status = existing.status;
    if (existing.asset_type === 'MONEY') {
      const remAmt = Math.max(0, existing.total_amount - sumAmt);
      if (remAmt <= 0 && existing.total_amount > 0) status = 'SETTLED';
      else if (sumAmt > 0) status = 'PARTIAL';
      else status = 'PENDING';

      await getPool().query(
        `UPDATE credit_debts SET paid_amount = :sumAmt, remaining_amount = :remAmt, status = :status WHERE id = :debtId`,
        { sumAmt, remAmt, status, debtId }
      );
    } else {
      const totYway = kpyToYway(existing.total_gold_k, existing.total_gold_p, existing.total_gold_y);
      const pdYway = kpyToYway(sumK, sumP, sumY);
      const rmYway = Math.max(0, totYway - pdYway);
      const remKpy = ywayToKpy(rmYway);

      if (rmYway <= 0 && totYway > 0) status = 'SETTLED';
      else if (pdYway > 0) status = 'PARTIAL';
      else status = 'PENDING';

      const pdKpy = ywayToKpy(pdYway);
      await getPool().query(
        `UPDATE credit_debts SET
          paid_gold_k = :pk, paid_gold_p = :pp, paid_gold_y = :py,
          remaining_gold_k = :rk, remaining_gold_p = :rp, remaining_gold_y = :ry,
          status = :status
        WHERE id = :debtId`,
        {
          pk: pdKpy.kyat,
          pp: pdKpy.pae,
          py: pdKpy.yway,
          rk: remKpy.kyat,
          rp: remKpy.pae,
          ry: remKpy.yway,
          status,
          debtId,
        }
      );
    }

    return this.getCreditDebt(id);
  },
};
