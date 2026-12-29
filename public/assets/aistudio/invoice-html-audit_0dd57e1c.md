## Part 1 — Real-World Bugs Found

This input is a **static HTML document**, not an automation or application script. Python exceptions, API response handling, browser waits, and library deprecations do not apply because there is no executable JavaScript, Python, network, or automation code. I can’t use a Context7 lookup tool in this chat.

- **First character before `<!DOCTYPE html>` →** The stray `i` is parsed as document content before the doctype; the browser may enter quirks mode. **Fix:** make the doctype the first bytes in the document.
- **`#INVOICE#`, `#DATE#`, `#EMAIL#`, and `$date` →** They are never interpolated by this static file and will appear literally; `$date` is not valid template syntax by itself. **Fix:** supply real values through a trusted template/data layer, or label the document as a sample. The replacement below uses explicit sample values.
- **Quantity and unit price →** `0.0095 × 445.36 = 4.23092`, not `445.36`; the displayed line total and invoice total therefore conflict with the implied unit price. **Fix:** make the sample line items and totals arithmetically consistent.
- **PayPal branding, a phone number, a Bitcoin charge, and a 24-hour call prompt →** This combination can mislead recipients into believing the invoice or support contact is genuine. The HTML itself cannot authenticate the seller or phone number. **Fix:** the replacement is an unmistakably fictional sample and removes real-company branding and payment/contact instructions.
- **Fixed `.wrapper` height →** Content can overflow or be clipped when fonts, print settings, or text length differ. **Fix:** use a minimum height and allow the page to grow.
- **No viewport metadata / fixed A4 width →** The layout can be difficult to read on narrow screens. **Fix:** use a fluid screen layout and apply A4 sizing only when printing.
- **Column widths and inline width overrides →** Percentages across columns are inconsistent and are repeated on body cells, so the browser may distribute columns unexpectedly. **Fix:** define columns once with a `<colgroup>` and use a responsive table wrapper.
- **Encoding / Windows checklist →** The charset declaration is present, but it only works as intended if the file is actually saved as UTF-8. A browser-rendered HTML file does not itself trigger Python’s Windows stdout encoding issue. **Fix:** save the source as UTF-8; the replacement uses ordinary UTF-8 text.
- **Footer copyright year →** A hard-coded year becomes stale. **Fix:** omit a real-company copyright claim from a sample document.

## Part 2 — Complete Safe Replacement Code

This is a **fictional demonstration invoice**, not a PayPal invoice and not a request for payment. Save the complete source as UTF-8, for example `sample-invoice.html`.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Sample Invoice — Example Demo Co.</title>
  <style>
    :root {
      color-scheme: light;
      font-family: Arial, Helvetica, sans-serif;
      color: #17202a;
      background: #f3f5f7;
    }

    * { box-sizing: border-box; }

    body {
      margin: 0;
      padding: 24px;
      background: #f3f5f7;
    }

    .invoice {
      position: relative;
      width: min(100%, 850px);
      min-height: 900px;
      margin: 0 auto;
      padding: 52px;
      overflow: hidden;
      background: #fff;
      border: 1px solid #d9dee5;
      box-shadow: 0 8px 28px rgb(20 35 50 / 10%);
    }

    .sample-banner {
      margin: -52px -52px 34px;
      padding: 12px 20px;
      background: #fff0d6;
      color: #704600;
      text-align: center;
      font-size: 14px;
      font-weight: 700;
      letter-spacing: .06em;
      text-transform: uppercase;
    }

    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 24px;
    }

    .company-name {
      margin: 0 0 8px;
      color: #174a72;
      font-size: 25px;
    }

    .muted, address { color: #586575; }
    address { font-style: normal; line-height: 1.5; }

    h1 {
      margin: 0;
      font-size: 32px;
      text-align: right;
    }

    .invoice-meta {
      margin-top: 10px;
      color: #586575;
      line-height: 1.6;
      text-align: right;
    }

    .bill-to {
      margin: 38px 0 26px;
      line-height: 1.6;
    }

    .bill-to h2, .summary h2 {
      margin: 0 0 8px;
      font-size: 15px;
      text-transform: uppercase;
      letter-spacing: .04em;
    }

    .amount-due {
      margin: 26px 0 18px;
      padding: 18px 20px;
      background: #f1f6fa;
      border-left: 4px solid #2674a6;
      font-size: 20px;
      font-weight: 700;
    }

    .table-wrap { width: 100%; overflow-x: auto; }

    table {
      width: 100%;
      margin-top: 24px;
      border-collapse: collapse;
      font-size: 15px;
    }

    th, td {
      padding: 12px 10px;
      border-bottom: 1px solid #d9dee5;
      text-align: left;
    }

    thead th {
      border-bottom: 2px solid #8793a1;
      color: #344252;
    }

    .numeric { text-align: right; white-space: nowrap; }
    .totals td { border-bottom: 0; }
    .totals tr:first-child td { padding-top: 18px; }
    .grand-total td { border-top: 2px solid #8793a1; font-weight: 700; }

    .notice {
      margin-top: 30px;
      padding: 14px 16px;
      border: 1px solid #e2e6eb;
      color: #586575;
      line-height: 1.5;
    }

    .footer {
      margin-top: 36px;
      padding-top: 14px;
      border-top: 1px solid #e2e6eb;
      color: #586575;
      font-size: 12px;
      line-height: 1.5;
      text-align: center;
    }

    @media (max-width: 600px) {
      body { padding: 0; }
      .invoice { min-height: 100vh; padding: 24px; border: 0; box-shadow: none; }
      .sample-banner { margin: -24px -24px 26px; }
      .header { flex-direction: column; }
      h1, .invoice-meta { text-align: left; }
      table { min-width: 560px; }
    }

    @page { size: A4; margin: 16mm; }

    @media print {
      :root, body { background: #fff; }
      body { padding: 0; }
      .invoice {
        width: auto;
        min-height: 0;
        margin: 0;
        padding: 0;
        overflow: visible;
        border: 0;
        box-shadow: none;
      }
      .sample-banner { margin: 0 0 28px; print-color-adjust: exact; }
      .table-wrap { overflow: visible; }
      table { min-width: 0; }
      tr { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <main class="invoice" aria-labelledby="invoice-title">
    <div class="sample-banner">Sample only — not a real invoice; no payment is due</div>

    <header class="header">
      <div>
        <p class="company-name"><strong>Example Demo Co.</strong></p>
        <address>
          100 Example Street<br>
          Example City, EX 00000<br>
          Fictional sample business
        </address>
      </div>
      <div>
        <h1 id="invoice-title">Invoice</h1>
        <div class="invoice-meta">
          Invoice number: DEMO-2026-001<br>
          Issue date: January 15, 2026<br>
          Due date: January 30, 2026
        </div>
      </div>
    </header>

    <section class="bill-to" aria-labelledby="bill-to-title">
      <h2 id="bill-to-title">Billed to</h2>
      <div>Sample Customer</div>
      <div class="muted">customer@example.invalid</div>
    </section>

    <p class="amount-due">Sample total: $50.00 USD</p>

    <div class="table-wrap">
      <table>
        <colgroup>
          <col style="width: 48%">
          <col style="width: 16%">
          <col style="width: 18%">
          <col style="width: 18%">
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Description</th>
            <th scope="col" class="numeric">Quantity</th>
            <th scope="col" class="numeric">Unit price</th>
            <th scope="col" class="numeric">Line total</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Demonstration service</td>
            <td class="numeric">2</td>
            <td class="numeric">$25.00</td>
            <td class="numeric">$50.00</td>
          </tr>
        </tbody>
        <tfoot class="totals">
          <tr>
            <td colspan="3" class="numeric">Subtotal</td>
            <td class="numeric">$50.00</td>
          </tr>
          <tr>
            <td colspan="3" class="numeric">Tax</td>
            <td class="numeric">$0.00</td>
          </tr>
          <tr class="grand-total">
            <td colspan="3" class="numeric">Sample total</td>
            <td class="numeric">$50.00</td>
          </tr>
        </tfoot>
      </table>
    </div>

    <p class="notice">
      This page is a fictional design example for layout testing. It is not issued by
      a payment provider or real business, and it contains no payment instructions.
    </p>

    <footer class="footer">
      Example Demo Co. is fictional. This sample has no legal or payment value.
    </footer>
  </main>
</body>
</html>
```
