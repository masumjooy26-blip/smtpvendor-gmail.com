import React, { useState } from 'react';
import { Download, FileText, Printer, X } from 'lucide-react';
import { Lang } from '../types';

interface InvoiceTemplateModalProps {
  lang: Lang;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export const InvoiceTemplateModal: React.FC<InvoiceTemplateModalProps> = ({
  lang,
  onClose,
  onNotify,
}) => {
  const [invoiceNumber, setInvoiceNumber] = useState('DEMO-2026-001');
  const [issueDate, setIssueDate] = useState('January 15, 2026');
  const [dueDate, setDueDate] = useState('January 30, 2026');
  const [clientName, setClientName] = useState('Sample Customer');
  const [clientEmail, setClientEmail] = useState('customer@example.invalid');
  const [description, setDescription] = useState('Demonstration service');
  const [quantity, setQuantity] = useState(2);
  const [unitPrice, setUnitPrice] = useState(25.00);

  const subtotal = quantity * unitPrice;
  const tax = 0.00;
  const grandTotal = subtotal + tax;

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadHtml = () => {
    const htmlContent = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Sample Invoice — Example Demo Co.</title>
  <style>
    :root { color-scheme: light; font-family: Arial, Helvetica, sans-serif; color: #17202a; background: #f3f5f7; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: #f3f5f7; }
    .invoice { position: relative; width: min(100%, 850px); min-height: 900px; margin: 0 auto; padding: 52px; overflow: hidden; background: #fff; border: 1px solid #d9dee5; box-shadow: 0 8px 28px rgb(20 35 50 / 10%); }
    .sample-banner { margin: -52px -52px 34px; padding: 12px 20px; background: #fff0d6; color: #704600; text-align: center; font-size: 14px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; }
    .company-name { margin: 0 0 8px; color: #174a72; font-size: 25px; }
    .muted, address { color: #586575; }
    address { font-style: normal; line-height: 1.5; }
    h1 { margin: 0; font-size: 32px; text-align: right; }
    .invoice-meta { margin-top: 10px; color: #586575; line-height: 1.6; text-align: right; }
    .bill-to { margin: 38px 0 26px; line-height: 1.6; }
    .bill-to h2 { margin: 0 0 8px; font-size: 15px; text-transform: uppercase; letter-spacing: .04em; }
    .amount-due { margin: 26px 0 18px; padding: 18px 20px; background: #f1f6fa; border-left: 4px solid #2674a6; font-size: 20px; font-weight: 700; }
    .table-wrap { width: 100%; overflow-x: auto; }
    table { width: 100%; margin-top: 24px; border-collapse: collapse; font-size: 15px; }
    th, td { padding: 12px 10px; border-bottom: 1px solid #d9dee5; text-align: left; }
    thead th { border-bottom: 2px solid #8793a1; color: #344252; }
    .numeric { text-align: right; white-space: nowrap; }
    .totals td { border-bottom: 0; }
    .totals tr:first-child td { padding-top: 18px; }
    .grand-total td { border-top: 2px solid #8793a1; font-weight: 700; }
    .notice { margin-top: 30px; padding: 14px 16px; border: 1px solid #e2e6eb; color: #586575; line-height: 1.5; }
    .footer { margin-top: 36px; padding-top: 14px; border-top: 1px solid #e2e6eb; color: #586575; font-size: 12px; line-height: 1.5; text-align: center; }
  </style>
</head>
<body>
  <main class="invoice">
    <div class="sample-banner">Sample only — not a real invoice; no payment is due</div>
    <header class="header">
      <div>
        <p class="company-name"><strong>Example Demo Co.</strong></p>
        <address>100 Example Street<br>Example City, EX 00000<br>Fictional sample business</address>
      </div>
      <div>
        <h1>Invoice</h1>
        <div class="invoice-meta">
          Invoice number: ${invoiceNumber}<br>
          Issue date: ${issueDate}<br>
          Due date: ${dueDate}
        </div>
      </div>
    </header>
    <section class="bill-to">
      <h2>Billed to</h2>
      <div>${clientName}</div>
      <div class="muted">${clientEmail}</div>
    </section>
    <p class="amount-due">Sample total: $${grandTotal.toFixed(2)} USD</p>
    <div class="table-wrap">
      <table>
        <colgroup><col style="width: 48%"><col style="width: 16%"><col style="width: 18%"><col style="width: 18%"></colgroup>
        <thead>
          <tr>
            <th>Description</th>
            <th class="numeric">Quantity</th>
            <th class="numeric">Unit price</th>
            <th class="numeric">Line total</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>${description}</td>
            <td class="numeric">${quantity}</td>
            <td class="numeric">$${unitPrice.toFixed(2)}</td>
            <td class="numeric">$${subtotal.toFixed(2)}</td>
          </tr>
        </tbody>
        <tfoot class="totals">
          <tr><td colspan="3" class="numeric">Subtotal</td><td class="numeric">$${subtotal.toFixed(2)}</td></tr>
          <tr><td colspan="3" class="numeric">Tax</td><td class="numeric">$${tax.toFixed(2)}</td></tr>
          <tr class="grand-total"><td colspan="3" class="numeric">Sample total</td><td class="numeric">$${grandTotal.toFixed(2)}</td></tr>
        </tfoot>
      </table>
    </div>
    <p class="notice">This page is a fictional design example for layout testing. It is not issued by a payment provider or real business, and it contains no payment instructions.</p>
    <footer class="footer">Example Demo Co. is fictional. This sample has no legal or payment value.</footer>
  </main>
</body>
</html>`;

    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${invoiceNumber}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify(lang === 'bn' ? 'ইনভয়েস HTML ডাউনলোড হয়েছে।' : 'Invoice HTML downloaded successfully.');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-4xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              <FileText className="w-4 h-4 text-amber-500" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {lang === 'bn' ? 'স্যাম্পল ইনভয়েস কনসোল ও জেনারেটর' : 'Sample Invoice Template Console'}
              </h2>
              <p className="text-xs text-slate-500">
                {lang === 'bn' ? 'সম্পাদনা, প্রিভিউ ও ডাউনলোড করুন' : 'Live Preview, Customize & Export'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              <Printer className="w-3.5 h-3.5 text-amber-500" />
              <span>Print</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadHtml}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download HTML</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Controls Editor */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Invoice Number</label>
              <input
                type="text"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Client Name</label>
              <input
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Client Email</label>
              <input
                type="email"
                value={clientEmail}
                onChange={(e) => setClientEmail(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Description</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Quantity</label>
              <input
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value) || 1)}
                className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Unit Price ($)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={unitPrice}
                onChange={(e) => setUnitPrice(Number(e.target.value) || 0)}
                className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>
          </div>

          {/* Rendered Invoice Preview Card */}
          <div className="bg-[#f3f5f7] p-6 rounded-xl border border-slate-200 dark:border-slate-800 flex justify-center">
            <main className="invoice relative w-full max-w-[850px] bg-white text-[#17202a] p-12 border border-[#d9dee5] shadow-lg rounded-none">
              <div className="sample-banner -mx-12 -mt-12 mb-8 px-5 py-3 bg-[#fff0d6] text-[#704600] text-center font-bold text-sm tracking-wider uppercase">
                Sample only — not a real invoice; no payment is due
              </div>

              <header className="flex justify-between items-start gap-6">
                <div>
                  <p className="company-name text-2xl font-bold text-[#174a72] mb-2">Example Demo Co.</p>
                  <address className="not-italic text-[#586575] leading-relaxed text-sm">
                    100 Example Street<br />
                    Example City, EX 00000<br />
                    Fictional sample business
                  </address>
                </div>
                <div>
                  <h1 className="text-3xl font-bold text-right">Invoice</h1>
                  <div className="invoice-meta mt-2.5 text-[#586575] leading-relaxed text-right text-sm">
                    Invoice number: {invoiceNumber}<br />
                    Issue date: {issueDate}<br />
                    Due date: {dueDate}
                  </div>
                </div>
              </header>

              <section className="bill-to my-9 text-sm leading-relaxed">
                <h2 className="font-bold text-xs uppercase tracking-wider mb-2">Billed to</h2>
                <div className="font-semibold text-slate-900">{clientName}</div>
                <div className="text-[#586575] font-mono">{clientEmail}</div>
              </section>

              <p className="amount-due my-6 p-4 bg-[#f1f6fa] border-l-4 border-[#2674a6] font-bold text-lg">
                Sample total: ${grandTotal.toFixed(2)} USD
              </p>

              <div className="table-wrap overflow-x-auto">
                <table className="w-full mt-6 border-collapse text-sm">
                  <thead>
                    <tr className="border-b-2 border-[#8793a1] text-[#344252]">
                      <th className="py-3 px-2 text-left">Description</th>
                      <th className="py-3 px-2 text-right">Quantity</th>
                      <th className="py-3 px-2 text-right">Unit price</th>
                      <th className="py-3 px-2 text-right">Line total</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-[#d9dee5]">
                      <td className="py-3 px-2">{description}</td>
                      <td className="py-3 px-2 text-right font-mono">{quantity}</td>
                      <td className="py-3 px-2 text-right font-mono">${unitPrice.toFixed(2)}</td>
                      <td className="py-3 px-2 text-right font-mono">${subtotal.toFixed(2)}</td>
                    </tr>
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={3} className="py-3 px-2 text-right font-medium">Subtotal</td>
                      <td className="py-3 px-2 text-right font-mono">${subtotal.toFixed(2)}</td>
                    </tr>
                    <tr>
                      <td colSpan={3} className="py-3 px-2 text-right font-medium">Tax</td>
                      <td className="py-3 px-2 text-right font-mono">${tax.toFixed(2)}</td>
                    </tr>
                    <tr className="border-t-2 border-[#8793a1] font-bold">
                      <td colSpan={3} className="py-3 px-2 text-right">Sample total</td>
                      <td className="py-3 px-2 text-right font-mono">${grandTotal.toFixed(2)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <p className="notice mt-8 p-3.5 border border-[#e2e6eb] text-[#586575] text-xs leading-relaxed">
                This page is a fictional design example for layout testing. It is not issued by a payment provider or real business, and it contains no payment instructions.
              </p>

              <footer className="footer mt-9 pt-3.5 border-t border-[#e2e6eb] text-[#586575] text-center text-xs">
                Example Demo Co. is fictional. This sample has no legal or payment value.
              </footer>
            </main>
          </div>
        </div>
      </div>
    </div>
  );
};
