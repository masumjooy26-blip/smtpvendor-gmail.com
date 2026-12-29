import {
  BadgeCheck,
  Briefcase,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  Plus,
  Search,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { FormEvent, Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  BusinessConfig,
  BusinessSaleRecord,
  BusinessSummary,
  Lang,
} from '../types';
import { authFetch, downloadProtectedFile } from '../utils/authFetch';

interface BusinessHisabPanelProps {
  lang: Lang;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

const PAYMENT_METHODS = ['Cash', 'bKash', 'Nagad', 'Rocket', 'Bank', 'Binance / USDT'];

function formatMoney(amount: number, currency: 'BDT' | 'USD'): string {
  const num = Number(amount) || 0;
  const formatted = Number.isInteger(num)
    ? num.toLocaleString('en-US')
    : num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'USD' ? `$${formatted}` : `৳${formatted}`;
}

export function BusinessHisabPanel({ lang, onNotify }: BusinessHisabPanelProps) {
  const [config, setConfig] = useState<BusinessConfig>({
    ledgerName: 'MHITSOLUTION — বিজনেস হিসাব',
    defaultCurrency: 'BDT',
  });
  const [sales, setSales] = useState<BusinessSaleRecord[]>([]);
  const [summary, setSummary] = useState<BusinessSummary>({
    totalTransactions: 0,
    totalQuantitySold: 0,
    bdt: { totalSell: 0, totalPaid: 0, totalDue: 0 },
    usd: { totalSell: 0, totalPaid: 0, totalDue: 0 },
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Editable ledger name
  const [editingLedgerName, setEditingLedgerName] = useState(false);
  const [ledgerNameDraft, setLedgerNameDraft] = useState('');

  // New Sale Form state
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [itemName, setItemName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [manualTotal, setManualTotal] = useState('');
  const [paidAmount, setPaidAmount] = useState('0');
  const [currency, setCurrency] = useState<'BDT' | 'USD'>('BDT');
  const [paymentMethod, setPaymentMethod] = useState('bKash');
  const [saleDate, setSaleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');

  // Filter / search / expand
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'due' | 'paid'>('all');
  const [expandedSaleId, setExpandedSaleId] = useState<string | null>(null);

  // Payment collection modal
  const [payingSale, setPayingSale] = useState<BusinessSaleRecord | null>(null);
  const [collectAmount, setCollectAmount] = useState('');
  const [collectMethod, setCollectMethod] = useState('bKash');
  const [collectDate, setCollectDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [collectNote, setCollectNote] = useState('');

  const loadBusiness = useCallback(async () => {
    try {
      const res = await authFetch('/api/business');
      const data = (await res.json()) as {
        config?: BusinessConfig;
        sales?: BusinessSaleRecord[];
        summary?: BusinessSummary;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Failed to load business ledger');
      if (data.config) {
        setConfig(data.config);
        setLedgerNameDraft(data.config.ledgerName);
        setCurrency(data.config.defaultCurrency);
      }
      if (data.sales) setSales(data.sales);
      if (data.summary) setSummary(data.summary);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Business Hisab', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadBusiness();
  }, [loadBusiness]);

  const computedTotal = useMemo(() => {
    const manual = Number(manualTotal);
    if (manualTotal.trim() !== '' && Number.isFinite(manual) && manual > 0) {
      return Math.round(manual * 100) / 100;
    }
    const qty = Math.max(1, Math.floor(Number(quantity) || 1));
    const rate = Math.max(0, Number(unitPrice) || 0);
    return Math.round(qty * rate * 100) / 100;
  }, [manualTotal, quantity, unitPrice]);

  const previewPaid = Math.min(computedTotal, Math.max(0, Number(paidAmount) || 0));
  const previewDue = Math.max(0, Math.round((computedTotal - previewPaid) * 100) / 100);

  const handleSaveLedgerName = async (e: FormEvent) => {
    e.preventDefault();
    if (!ledgerNameDraft.trim()) return;
    setBusy(true);
    try {
      const res = await authFetch('/api/business/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ledgerName: ledgerNameDraft.trim(), defaultCurrency: currency }),
      });
      const data = (await res.json()) as {
        config?: BusinessConfig;
        sales?: BusinessSaleRecord[];
        summary?: BusinessSummary;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Failed to save ledger name');
      if (data.config) setConfig(data.config);
      setEditingLedgerName(false);
      onNotify(
        lang === 'bn' ? 'বিজনেস হিসাবের নাম আপডেট হয়েছে।' : 'Business ledger name updated.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddSale = async (e: FormEvent) => {
    e.preventDefault();
    if (!clientName.trim() || !itemName.trim()) {
      onNotify(
        lang === 'bn'
          ? 'ক্লায়েন্টের নাম এবং পণ্যের/অ্যাকাউন্টের নাম লিখুন।'
          : 'Client name and item name are required.',
        'error'
      );
      return;
    }
    if (computedTotal <= 0) {
      onNotify(
        lang === 'bn'
          ? 'সেল মূল্য (প্রতি পিস দাম বা মোট বিল) ০ এর বেশি হতে হবে।'
          : 'Total sale amount must be greater than 0.',
        'error'
      );
      return;
    }

    setBusy(true);
    try {
      const res = await authFetch('/api/business/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName: config.ledgerName,
          clientName: clientName.trim(),
          clientPhone: clientPhone.trim(),
          itemName: itemName.trim(),
          quantity: Math.max(1, Math.floor(Number(quantity) || 1)),
          unitPrice: Number(unitPrice) || 0,
          totalAmount: computedTotal,
          paidAmount: Number(paidAmount) || 0,
          currency,
          paymentMethod,
          saleDate,
          notes: notes.trim(),
        }),
      });
      const data = (await res.json()) as {
        sales?: BusinessSaleRecord[];
        summary?: BusinessSummary;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Failed to save sale');
      if (data.sales) setSales(data.sales);
      if (data.summary) setSummary(data.summary);

      // Reset form cleanly
      setClientName('');
      setClientPhone('');
      setItemName('');
      setQuantity('1');
      setUnitPrice('');
      setManualTotal('');
      setPaidAmount('0');
      setNotes('');

      onNotify(
        lang === 'bn'
          ? 'সেল ও ক্লায়েন্ট হিসাব সফলভাবে যুক্ত হয়েছে।'
          : 'Sale entry recorded in Business Hisab.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add sale', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenPaymentModal = (sale: BusinessSaleRecord) => {
    setPayingSale(sale);
    setCollectAmount(String(sale.dueAmount));
    setCollectMethod(sale.paymentMethod || 'bKash');
    setCollectDate(new Date().toISOString().slice(0, 10));
    setCollectNote('');
  };

  const handleRecordPayment = async (
    saleId: string,
    amount: number,
    method: string,
    date: string,
    note: string
  ) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/business/sales/${encodeURIComponent(saleId)}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, method, date, note }),
      });
      const data = (await res.json()) as {
        sales?: BusinessSaleRecord[];
        summary?: BusinessSummary;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Failed to record payment');
      if (data.sales) setSales(data.sales);
      if (data.summary) setSummary(data.summary);
      setPayingSale(null);
      onNotify(
        lang === 'bn' ? 'ক্লায়েন্টের পেমেন্ট জমা হয়েছে।' : 'Client payment recorded.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Payment failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSale = async (sale: BusinessSaleRecord) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/business/sales/${encodeURIComponent(sale.id)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as {
        sales?: BusinessSaleRecord[];
        summary?: BusinessSummary;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Failed to delete entry');
      if (data.sales) setSales(data.sales);
      if (data.summary) setSummary(data.summary);
      onNotify(
        lang === 'bn'
          ? `${sale.clientName}-এর হিসাব মুছে ফেলা হয়েছে।`
          : `Removed entry for ${sale.clientName}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      await downloadProtectedFile('/api/business/export', 'MHITSOLUTION_Business_Hisab.csv');
      onNotify(
        lang === 'bn'
          ? 'বিজনেস হিসাব CSV ডাউনলোড হয়েছে।'
          : 'Business Hisab CSV downloaded.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed', 'error');
    }
  };

  const filteredSales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sales.filter((s) => {
      if (statusFilter === 'due' && s.dueAmount <= 0) return false;
      if (statusFilter === 'paid' && s.dueAmount > 0) return false;
      if (!q) return true;
      return (
        s.clientName.toLowerCase().includes(q) ||
        s.itemName.toLowerCase().includes(q) ||
        (s.clientPhone || '').toLowerCase().includes(q) ||
        (s.notes || '').toLowerCase().includes(q)
      );
    });
  }, [sales, searchQuery, statusFilter]);

  // Client-wise summary ("কোন ক্লায়েন্টের কাছে কয় টাকা পাবো")
  const clientSummaryRows = useMemo(() => {
    const map = new Map<
      string,
      {
        clientName: string;
        clientPhone?: string;
        qty: number;
        bdtSell: number;
        bdtPaid: number;
        bdtDue: number;
        usdSell: number;
        usdPaid: number;
        usdDue: number;
      }
    >();
    for (const s of sales) {
      const key = s.clientName.trim().toLowerCase();
      const existing = map.get(key) || {
        clientName: s.clientName,
        clientPhone: s.clientPhone,
        qty: 0,
        bdtSell: 0,
        bdtPaid: 0,
        bdtDue: 0,
        usdSell: 0,
        usdPaid: 0,
        usdDue: 0,
      };
      existing.qty += s.quantity;
      if (s.currency === 'USD') {
        existing.usdSell += s.totalAmount;
        existing.usdPaid += s.paidAmount;
        existing.usdDue += s.dueAmount;
      } else {
        existing.bdtSell += s.totalAmount;
        existing.bdtPaid += s.paidAmount;
        existing.bdtDue += s.dueAmount;
      }
      if (!existing.clientPhone && s.clientPhone) existing.clientPhone = s.clientPhone;
      map.set(key, existing);
    }
    return Array.from(map.values()).sort(
      (a, b) => b.bdtDue + b.usdDue * 120 - (a.bdtDue + a.usdDue * 120)
    );
  }, [sales]);

  return (
    <div className="space-y-6">
      {/* Top Header Banner with Editable Business Hisab Name */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              <Briefcase className="w-5 h-5 text-amber-500" />
            </div>
            <div className="min-w-0">
              {editingLedgerName ? (
                <form
                  onSubmit={(e) => void handleSaveLedgerName(e)}
                  className="flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    value={ledgerNameDraft}
                    onChange={(e) => setLedgerNameDraft(e.target.value)}
                    className="px-2.5 py-1 rounded-md text-sm font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                    placeholder={lang === 'bn' ? 'বিজনেসের নাম...' : 'Business Ledger Name...'}
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'সেভ' : 'Save'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLedgerName(false);
                      setLedgerNameDraft(config.ledgerName);
                    }}
                    className="px-2 py-1 rounded-md text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                  >
                    {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                    {config.ledgerName}
                  </h1>
                  <button
                    type="button"
                    onClick={() => {
                      setLedgerNameDraft(config.ledgerName);
                      setEditingLedgerName(true);
                    }}
                    className="p-1 rounded text-slate-400 hover:text-amber-500 transition-colors"
                    title={lang === 'bn' ? 'বিজনেসের নাম এডিট করুন' : 'Rename Business Ledger'}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {lang === 'bn'
                  ? 'MHITSOLUTION · abdulla al noman — কয়টা সেল হয়েছে, ক্লায়েন্ট কত টাকা দিল এবং কয় টাকা পাবো তার পূর্ণাঙ্গ হিসাব'
                  : 'MHITSOLUTION · abdulla al noman — Track quantity sold, client payments received, and remaining receivable balance'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={sales.length === 0}
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-amber-500" />
            <span>{lang === 'bn' ? 'হিসাব CSV এক্সপোর্ট' : 'Export Hisab CSV'}</span>
          </button>
        </div>

        {/* 4 Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 pt-1">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'মোট সেল সংখ্যা' : 'Total Quantity Sold'}
            </div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {summary.totalQuantitySold.toLocaleString('en-US')}{' '}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                {lang === 'bn' ? 'পিস/ইউনিট' : 'units'}
              </span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1">
              {summary.totalTransactions} {lang === 'bn' ? 'টি অর্ডার এন্ট্রি' : 'order entries'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'মোট বিক্রয় (Total Sell)' : 'Total Sell Amount'}
            </div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
              {formatMoney(summary.bdt.totalSell, 'BDT')}
            </div>
            {summary.usd.totalSell > 0 && (
              <div className="text-xs font-mono tabular-nums text-sky-500/80 mt-1">
                + {formatMoney(summary.usd.totalSell, 'USD')}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'ক্লায়েন্ট দিয়েছে (জমা)' : 'Client Paid (Collected)'}
            </div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatMoney(summary.bdt.totalPaid, 'BDT')}
            </div>
            {summary.usd.totalPaid > 0 && (
              <div className="text-xs font-mono tabular-nums text-emerald-500/80 mt-1">
                + {formatMoney(summary.usd.totalPaid, 'USD')}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
            <div className="text-xs font-medium text-amber-800 dark:text-amber-300">
              {lang === 'bn' ? 'মোট পাবো / বকেয়া (Due)' : 'Total Receivable (Due)'}
            </div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300">
              {formatMoney(summary.bdt.totalDue, 'BDT')}
            </div>
            {summary.usd.totalDue > 0 && (
              <div className="text-xs font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1">
                + {formatMoney(summary.usd.totalDue, 'USD')}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Main Split: New Sale Entry Form + Client Receivable Breakdown */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Add Sale / Order Form */}
        <form
          onSubmit={(e) => void handleAddSale(e)}
          className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Plus className="w-4 h-4 text-amber-500" />
              <span>{lang === 'bn' ? 'নতুন সেল ও হিসাব যোগ করুন' : 'Record New Sale & Payment'}</span>
            </div>
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setCurrency('BDT')}
                className={`px-2 py-0.5 rounded font-semibold ${
                  currency === 'BDT'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                ৳ BDT
              </button>
              <button
                type="button"
                onClick={() => setCurrency('USD')}
                className={`px-2 py-0.5 rounded font-semibold ${
                  currency === 'USD'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                $ USD
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'ক্লায়েন্টের নাম *' : 'Client Name *'}
              </label>
              <input
                type="text"
                required
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder={lang === 'bn' ? 'যেমন: রফিক / ABC Buyer' : 'e.g. Rafiq / Buyer'}
                className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'ফোন / টেলিগ্রাম' : 'Phone / Contact'}
              </label>
              <input
                type="text"
                value={clientPhone}
                onChange={(e) => setClientPhone(e.target.value)}
                placeholder="017xxxxxxxx / @username"
                className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'কী সেল করলেন (পণ্য / অ্যাকাউন্ট) *' : 'Item / Service Sold *'}
              </label>
              <input
                type="text"
                required
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder={lang === 'bn' ? 'যেমন: Fresh Gmail 2FA প্যাক' : 'e.g. Fresh Gmail Accounts'}
                className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'তারিখ' : 'Sale Date'}
              </label>
              <input
                type="date"
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'কয়টা সেল (Qty)' : 'Qty Sold'}
              </label>
              <input
                type="number"
                min={1}
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? `প্রতিটার দাম (${currency === 'USD' ? '$' : '৳'})` : 'Unit Price'}
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={unitPrice}
                onChange={(e) => {
                  setUnitPrice(e.target.value);
                  setManualTotal('');
                }}
                placeholder="0"
                className="w-full px-3 py-2 rounded-lg text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'অথবা মোট বিল' : 'Or Total Bill'}
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={manualTotal}
                onChange={(e) => setManualTotal(e.target.value)}
                placeholder={String(computedTotal || 0)}
                className="w-full px-3 py-2 rounded-lg text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn'
                  ? `ক্লায়েন্ট কত টাকা দিল (${currency === 'USD' ? '$' : '৳'})`
                  : 'Client Paid Now'}
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'পেমেন্ট মাধ্যম' : 'Payment Method'}
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              {lang === 'bn' ? 'নোট / বিবরণ (ঐচ্ছিক)' : 'Notes (Optional)'}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={lang === 'bn' ? 'যেমন: আগামীকাল বাকি টাকা দিবে...' : 'e.g. Balance due next week...'}
              className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>

          {/* Live Calculation Strip */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="text-slate-500">{lang === 'bn' ? 'মোট বিল:' : 'Total:'} </span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {formatMoney(computedTotal, currency)}
              </span>
            </div>
            <div>
              <span className="text-slate-500">{lang === 'bn' ? 'দিল:' : 'Paid:'} </span>
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                {formatMoney(previewPaid, currency)}
              </span>
            </div>
            <div>
              <span className="text-slate-500">{lang === 'bn' ? 'পাবো:' : 'Due:'} </span>
              <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                {formatMoney(previewDue, currency)}
              </span>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>
              {busy
                ? lang === 'bn'
                  ? 'সেভ হচ্ছে...'
                  : 'Saving...'
                : lang === 'bn'
                ? 'সেল ও হিসাব সেভ করুন'
                : 'Save Sale Entry'}
            </span>
          </button>
        </form>

        {/* Right: Client-wise Due Summary */}
        <div className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'bn'
                  ? 'ক্লায়েন্ট অনুযায়ী হিসাব (কার কাছে কয় টাকা পাবো)'
                  : 'Client-Wise Receivables Summary'}
              </h2>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {clientSummaryRows.length} {lang === 'bn' ? 'জন ক্লায়েন্ট' : 'clients'}
            </span>
          </div>

          <div className="overflow-x-auto max-h-[380px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-4">{lang === 'bn' ? 'ক্লায়েন্ট' : 'Client'}</th>
                  <th className="py-2.5 px-3 text-right">{lang === 'bn' ? 'মোট সেল' : 'Qty'}</th>
                  <th className="py-2.5 px-3 text-right">{lang === 'bn' ? 'মোট বিল' : 'Billed'}</th>
                  <th className="py-2.5 px-3 text-right">{lang === 'bn' ? 'দিয়েছে' : 'Paid'}</th>
                  <th className="py-2.5 px-4 text-right">{lang === 'bn' ? 'পাবো (Due)' : 'Due'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {clientSummaryRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500 dark:text-slate-400">
                      {loading
                        ? lang === 'bn'
                          ? 'হিসাব লোড হচ্ছে...'
                          : 'Loading ledger...'
                        : lang === 'bn'
                        ? 'এখনো কোনো সেল এন্ট্রি নেই। বাম দিকের ফর্ম থেকে যোগ করুন।'
                        : 'No sales recorded yet. Use the form on the left to add one.'}
                    </td>
                  </tr>
                ) : (
                  clientSummaryRows.map((c) => (
                    <tr
                      key={c.clientName}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {c.clientName}
                        </div>
                        {c.clientPhone && (
                          <div className="text-[11px] font-mono text-slate-500">{c.clientPhone}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {c.qty}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {c.bdtSell > 0 && <div>{formatMoney(c.bdtSell, 'BDT')}</div>}
                        {c.usdSell > 0 && <div className="text-[11px]">{formatMoney(c.usdSell, 'USD')}</div>}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        {c.bdtPaid > 0 && <div>{formatMoney(c.bdtPaid, 'BDT')}</div>}
                        {c.usdPaid > 0 && <div className="text-[11px]">{formatMoney(c.usdPaid, 'USD')}</div>}
                        {c.bdtPaid === 0 && c.usdPaid === 0 && '৳0'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                        {c.bdtDue === 0 && c.usdDue === 0 ? (
                          <span className="text-emerald-600 dark:text-emerald-400">
                            {lang === 'bn' ? 'পরিশোধিত' : 'Settled'}
                          </span>
                        ) : (
                          <div className="text-amber-600 dark:text-amber-400">
                            {c.bdtDue > 0 && <div>{formatMoney(c.bdtDue, 'BDT')}</div>}
                            {c.usdDue > 0 && <div className="text-[11px]">{formatMoney(c.usdDue, 'USD')}</div>}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Full Sales Ledger Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Wallet className="w-4 h-4 text-amber-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'bn' ? 'সকল সেল ও পেমেন্ট তালিকা' : 'Sales & Payment Transactions'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={lang === 'bn' ? 'ক্লায়েন্ট বা পণ্য খুঁজুন...' : 'Search client or item...'}
                className="pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
              {(
                [
                  ['all', lang === 'bn' ? 'সব' : 'All'],
                  ['due', lang === 'bn' ? 'বকেয়া আছে' : 'Due'],
                  ['paid', lang === 'bn' ? 'পরিশোধিত' : 'Paid'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`px-2.5 py-1 rounded font-medium ${
                    statusFilter === key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="py-2.5 px-4">{lang === 'bn' ? 'তারিখ ও ক্লায়েন্ট' : 'Date & Client'}</th>
                <th className="py-2.5 px-3">{lang === 'bn' ? 'পণ্য / বিবরণ' : 'Item & Note'}</th>
                <th className="py-2.5 px-3 text-right">{lang === 'bn' ? 'সেল (Qty)' : 'Qty'}</th>
                <th className="py-2.5 px-3 text-right">{lang === 'bn' ? 'মোট বিল' : 'Total'}</th>
                <th className="py-2.5 px-3 text-right">{lang === 'bn' ? 'দিয়েছে' : 'Paid'}</th>
                <th className="py-2.5 px-3 text-right">{lang === 'bn' ? 'পাবো (Due)' : 'Due'}</th>
                <th className="py-2.5 px-4 text-right">{lang === 'bn' ? 'অ্যাকশন' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredSales.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    {lang === 'bn' ? 'কোনো হিসাব পাওয়া যায়নি।' : 'No matching records found.'}
                  </td>
                </tr>
              ) : (
                filteredSales.map((s) => {
                  const isExpanded = expandedSaleId === s.id;
                  return (
                    <Fragment key={s.id}>
                      <tr
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {s.clientName}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {s.saleDate}
                            {s.clientPhone ? ` · ${s.clientPhone}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-slate-800 dark:text-slate-200">
                            {s.itemName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {s.paymentMethod}
                            {s.notes ? ` · ${s.notes}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {s.quantity}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {formatMoney(s.totalAmount, s.currency)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                          {formatMoney(s.paidAmount, s.currency)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-bold">
                          {s.dueAmount <= 0 ? (
                            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                              <BadgeCheck className="w-3.5 h-3.5" />
                              <span>{lang === 'bn' ? 'পরিশোধিত' : 'Paid'}</span>
                            </span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400">
                              {formatMoney(s.dueAmount, s.currency)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            {s.dueAmount > 0 && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleOpenPaymentModal(s)}
                                  className="px-2 py-1 rounded text-[11px] font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap"
                                >
                                  {lang === 'bn' ? '+ টাকা জমা' : '+ Pay'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleRecordPayment(
                                      s.id,
                                      s.dueAmount,
                                      s.paymentMethod || 'Cash',
                                      new Date().toISOString().slice(0, 10),
                                      'Full remaining balance settled'
                                    )
                                  }
                                  className="px-2 py-1 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 whitespace-nowrap"
                                >
                                  {lang === 'bn' ? 'Full Paid' : 'Full Paid'}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedSaleId(isExpanded ? null : s.id)
                              }
                              className="p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                              title={lang === 'bn' ? 'পেমেন্ট হিস্ট্রি' : 'Payment history'}
                            >
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDeleteSale(s)}
                              className="p-1.5 rounded text-slate-400 hover:text-red-500 transition-colors"
                              title={lang === 'bn' ? 'মুছে ফেলুন' : 'Delete'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr key={`${s.id}_history`} className="bg-slate-50/70 dark:bg-slate-950/60">
                          <td colSpan={7} className="px-6 py-3">
                            <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                              {lang === 'bn' ? 'জমাকৃত পেমেন্টের বিবরণ:' : 'Payment Installments:'}
                            </div>
                            {!s.payments || s.payments.length === 0 ? (
                              <div className="text-[11px] text-slate-500">
                                {lang === 'bn'
                                  ? 'এখনো কোনো টাকা জমা হয়নি।'
                                  : 'No payments recorded yet.'}
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-2">
                                {s.payments.map((p) => (
                                  <div
                                    key={p.id}
                                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px]"
                                  >
                                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                                      {formatMoney(p.amount, s.currency)}
                                    </span>{' '}
                                    · {p.method} · <span className="font-mono">{p.date}</span>
                                    {p.note ? ` (${p.note})` : ''}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Collect Payment Modal */}
      {payingSale && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {lang === 'bn' ? 'বকেয়া টাকা জমা নিন' : 'Collect Client Payment'}
                </h3>
                <p className="text-xs text-slate-500">
                  {payingSale.clientName} · {lang === 'bn' ? 'বাকি:' : 'Due:'}{' '}
                  <span className="font-mono font-semibold text-amber-500">
                    {formatMoney(payingSale.dueAmount, payingSale.currency)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingSale(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleRecordPayment(
                  payingSale.id,
                  Number(collectAmount) || 0,
                  collectMethod,
                  collectDate,
                  collectNote
                );
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'bn' ? 'কত টাকা দিল' : 'Amount Received'}
                </label>
                <input
                  type="number"
                  min={0.01}
                  max={payingSale.dueAmount}
                  step="0.01"
                  required
                  value={collectAmount}
                  onChange={(e) => setCollectAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {lang === 'bn' ? 'মাধ্যম' : 'Method'}
                  </label>
                  <select
                    value={collectMethod}
                    onChange={(e) => setCollectMethod(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {lang === 'bn' ? 'তারিখ' : 'Date'}
                  </label>
                  <input
                    type="date"
                    value={collectDate}
                    onChange={(e) => setCollectDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'bn' ? 'নোট (ঐচ্ছিক)' : 'Note (Optional)'}
                </label>
                <input
                  type="text"
                  value={collectNote}
                  onChange={(e) => setCollectNote(e.target.value)}
                  placeholder="TxID / Reference..."
                  className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPayingSale(null)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                >
                  {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {busy
                    ? lang === 'bn'
                      ? 'সেভ হচ্ছে...'
                      : 'Saving...'
                    : lang === 'bn'
                    ? 'টাকা জমা করুন'
                    : 'Save Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
