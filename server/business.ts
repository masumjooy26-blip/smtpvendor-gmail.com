import {
  type BusinessConfig,
  type BusinessPaymentRecord,
  type BusinessSaleRecord,
  addHistoryLog,
  loadState,
  saveState,
} from './store.ts';

export interface BusinessSummary {
  totalTransactions: number;
  totalQuantitySold: number;
  bdt: { totalSell: number; totalPaid: number; totalDue: number };
  usd: { totalSell: number; totalPaid: number; totalDue: number };
}

function roundMoney(n: number): number {
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

function sanitizeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  const trimmed = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${trimmed.replace(/"/g, '""')}"`;
}

export function computeBusinessSummary(sales: BusinessSaleRecord[]): BusinessSummary {
  const bdt = { totalSell: 0, totalPaid: 0, totalDue: 0 };
  const usd = { totalSell: 0, totalPaid: 0, totalDue: 0 };
  let totalQuantitySold = 0;

  for (const s of sales) {
    totalQuantitySold += Number(s.quantity) || 0;
    const bucket = s.currency === 'USD' ? usd : bdt;
    bucket.totalSell += Number(s.totalAmount) || 0;
    bucket.totalPaid += Number(s.paidAmount) || 0;
    bucket.totalDue += Number(s.dueAmount) || 0;
  }

  return {
    totalTransactions: sales.length,
    totalQuantitySold,
    bdt: {
      totalSell: roundMoney(bdt.totalSell),
      totalPaid: roundMoney(bdt.totalPaid),
      totalDue: roundMoney(bdt.totalDue),
    },
    usd: {
      totalSell: roundMoney(usd.totalSell),
      totalPaid: roundMoney(usd.totalPaid),
      totalDue: roundMoney(usd.totalDue),
    },
  };
}

export function getBusinessSnapshot() {
  const state = loadState();
  const sales = state.businessSales || [];
  return {
    config: state.businessConfig,
    sales,
    summary: computeBusinessSummary(sales),
  };
}

export function updateBusinessSettings(input: {
  ledgerName?: string;
  defaultCurrency?: string;
}): { config: BusinessConfig; sales: BusinessSaleRecord[]; summary: BusinessSummary } {
  const state = loadState();
  const nextName = String(input.ledgerName || '').trim();
  if (nextName) {
    state.businessConfig.ledgerName = nextName.slice(0, 100);
  }
  if (input.defaultCurrency === 'BDT' || input.defaultCurrency === 'USD') {
    state.businessConfig.defaultCurrency = input.defaultCurrency;
  }
  saveState(state);
  return {
    config: state.businessConfig,
    sales: state.businessSales,
    summary: computeBusinessSummary(state.businessSales),
  };
}

export function addBusinessSale(input: {
  businessName?: string;
  clientName?: string;
  clientPhone?: string;
  itemName?: string;
  quantity?: unknown;
  unitPrice?: unknown;
  totalAmount?: unknown;
  paidAmount?: unknown;
  currency?: unknown;
  paymentMethod?: string;
  saleDate?: string;
  notes?: string;
}) {
  const clientName = String(input.clientName || '').trim();
  const itemName = String(input.itemName || '').trim();
  if (!clientName) {
    throw new Error('Client name is required.');
  }
  if (!itemName) {
    throw new Error('Item / Service name is required.');
  }

  const quantity = Math.max(1, Math.floor(Number(input.quantity) || 1));
  const unitPrice = roundMoney(Number(input.unitPrice) || 0);
  const explicitTotal =
    input.totalAmount !== undefined && input.totalAmount !== '' && input.totalAmount !== null
      ? roundMoney(Number(input.totalAmount))
      : 0;
  const totalAmount = explicitTotal > 0 ? explicitTotal : roundMoney(quantity * unitPrice);

  if (totalAmount <= 0) {
    throw new Error('Total sale amount must be greater than 0.');
  }

  const rawPaid = roundMoney(Number(input.paidAmount) || 0);
  const paidAmount = Math.min(totalAmount, rawPaid);
  const dueAmount = roundMoney(Math.max(0, totalAmount - paidAmount));
  const currency: 'BDT' | 'USD' = input.currency === 'USD' ? 'USD' : 'BDT';
  const paymentMethod = String(input.paymentMethod || 'Cash').trim() || 'Cash';
  const saleDate =
    String(input.saleDate || '').trim() || new Date().toISOString().slice(0, 10);

  const state = loadState();
  const businessName =
    String(input.businessName || '').trim() ||
    state.businessConfig.ledgerName ||
    'MHITSOLUTION — বিজনেস হিসাব';

  const now = new Date().toISOString();
  const payments: BusinessPaymentRecord[] =
    paidAmount > 0
      ? [
          {
            id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            amount: paidAmount,
            method: paymentMethod,
            date: saleDate,
            note: 'Initial payment',
          },
        ]
      : [];

  const sale: BusinessSaleRecord = {
    id: `sale_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    businessName,
    clientName: clientName.slice(0, 120),
    clientPhone: input.clientPhone ? String(input.clientPhone).trim().slice(0, 40) : undefined,
    itemName: itemName.slice(0, 140),
    quantity,
    unitPrice: unitPrice > 0 ? unitPrice : roundMoney(totalAmount / quantity),
    totalAmount,
    paidAmount,
    dueAmount,
    currency,
    paymentMethod,
    saleDate,
    notes: input.notes ? String(input.notes).trim().slice(0, 400) : undefined,
    payments,
    createdAt: now,
    updatedAt: now,
  };

  state.businessSales = [sale, ...state.businessSales];
  saveState(state);

  addHistoryLog({
    category: 'system',
    action: `Business Sale Recorded: ${sale.clientName} (${sale.quantity}x ${sale.itemName})`,
    detail: `Total ${sale.currency} ${sale.totalAmount} · Paid ${sale.paidAmount} · Due ${sale.dueAmount}`,
    status: 'success',
  });

  return {
    sale,
    config: state.businessConfig,
    sales: state.businessSales,
    summary: computeBusinessSummary(state.businessSales),
  };
}

export function recordBusinessPayment(
  saleId: string,
  input: { amount?: unknown; method?: string; date?: string; note?: string }
) {
  const amount = roundMoney(Number(input.amount) || 0);
  if (amount <= 0) {
    throw new Error('Payment amount must be greater than 0.');
  }

  const state = loadState();
  const idx = state.businessSales.findIndex((s) => s.id === saleId);
  if (idx === -1) {
    throw new Error('Sale entry not found.');
  }

  const current = state.businessSales[idx];
  const remaining = roundMoney(Math.max(0, current.totalAmount - current.paidAmount));
  if (remaining <= 0) {
    throw new Error('This client entry is already fully paid.');
  }

  const appliedAmount = Math.min(remaining, amount);
  const method = String(input.method || current.paymentMethod || 'Cash').trim() || 'Cash';
  const date = String(input.date || '').trim() || new Date().toISOString().slice(0, 10);

  const payment: BusinessPaymentRecord = {
    id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    amount: appliedAmount,
    method,
    date,
    note: input.note ? String(input.note).trim().slice(0, 200) : undefined,
  };

  const nextPaid = roundMoney(current.paidAmount + appliedAmount);
  const nextDue = roundMoney(Math.max(0, current.totalAmount - nextPaid));

  const updated: BusinessSaleRecord = {
    ...current,
    paidAmount: nextPaid,
    dueAmount: nextDue,
    payments: [...(current.payments || []), payment],
    updatedAt: new Date().toISOString(),
  };

  state.businessSales[idx] = updated;
  saveState(state);

  addHistoryLog({
    category: 'system',
    action: `Business Payment Received: ${updated.clientName}`,
    detail: `Received ${updated.currency} ${appliedAmount} via ${method} · Remaining Due: ${updated.dueAmount}`,
    status: 'success',
  });

  return {
    sale: updated,
    config: state.businessConfig,
    sales: state.businessSales,
    summary: computeBusinessSummary(state.businessSales),
  };
}

export function deleteBusinessSale(saleId: string) {
  const state = loadState();
  const target = state.businessSales.find((s) => s.id === saleId);
  if (!target) {
    throw new Error('Sale entry not found.');
  }
  state.businessSales = state.businessSales.filter((s) => s.id !== saleId);
  saveState(state);

  addHistoryLog({
    category: 'system',
    action: `Deleted Business Entry: ${target.clientName}`,
    detail: `${target.quantity}x ${target.itemName} (${target.currency} ${target.totalAmount})`,
    status: 'warning',
  });

  return {
    config: state.businessConfig,
    sales: state.businessSales,
    summary: computeBusinessSummary(state.businessSales),
  };
}

export function buildBusinessCsvExport(): string {
  const state = loadState();
  const headers = [
    'Sale Date',
    'Business Name',
    'Client Name',
    'Client Phone',
    'Item / Service',
    'Qty Sold',
    'Unit Price',
    'Total Amount',
    'Client Paid',
    'Due / Receivable',
    'Currency',
    'Payment Method',
    'Notes',
  ];
  const rows = state.businessSales.map((s) =>
    [
      s.saleDate,
      s.businessName,
      s.clientName,
      s.clientPhone || '',
      s.itemName,
      s.quantity,
      s.unitPrice,
      s.totalAmount,
      s.paidAmount,
      s.dueAmount,
      s.currency,
      s.paymentMethod,
      s.notes || '',
    ]
      .map(sanitizeCsvCell)
      .join(',')
  );

  // Prefix UTF-8 BOM so Microsoft Excel displays Bengali properly
  return '\uFEFF' + [headers.map(sanitizeCsvCell).join(','), ...rows].join('\n');
}
