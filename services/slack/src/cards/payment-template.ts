/**
 * cards/payment-template.ts — HTML/CSS for the payment request card image.
 *
 * Rasterized to PNG by node-html-to-image (headless Chromium).
 * Self-contained HTML — no external assets. Sized to 680×360 so PNG crops tight.
 * Supplier name comes from the orchestrator (not a raw address).
 */

export type PaymentCardData = {
  supplierName: string;
  amount: string;
  token: string;
  network: string;
  requestId: string;
  next: string;
};

export function paymentCardHtml(d: PaymentCardData): string {
  const amountStr = `${esc(d.amount)} ${esc(d.token)}`;
  return /* html */ `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 680px; height: 360px; }
  body {
    font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    background: transparent;
  }
  .card {
    width: 680px; height: 360px;
    border-radius: 28px; padding: 40px 44px;
    position: relative; overflow: hidden;
    color: #e9edf6;
    background:
      radial-gradient(1200px 400px at 85% -10%, rgba(99,102,241,0.35), transparent 60%),
      radial-gradient(900px 500px at -10% 110%, rgba(16,185,129,0.22), transparent 55%),
      linear-gradient(135deg, #0a0e1a 0%, #111a33 55%, #0a0e1a 100%);
    border: 1px solid rgba(255,255,255,0.08);
  }
  .card::before {
    content: ""; position: absolute; inset: 0;
    background: linear-gradient(180deg, rgba(255,255,255,0.06), transparent 30%);
    pointer-events: none;
  }
  .top { display: flex; align-items: center; justify-content: space-between; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .logo {
    width: 44px; height: 44px; border-radius: 12px;
    background: linear-gradient(135deg, #6366f1, #22d3ee);
    display: flex; align-items: center; justify-content: center; font-size: 24px;
  }
  .brand .t { font-size: 15px; letter-spacing: .14em; text-transform: uppercase; color: #9aa6c4; }
  .pill {
    font-size: 12px; letter-spacing: .08em; text-transform: uppercase;
    color: #c7f9e9; background: rgba(16,185,129,0.14);
    border: 1px solid rgba(16,185,129,0.35); padding: 7px 14px; border-radius: 999px;
  }
  .amount {
    margin-top: 40px; font-size: 64px; font-weight: 700; letter-spacing: -0.02em;
    background: linear-gradient(90deg, #ffffff, #c9d4ff);
    -webkit-background-clip: text; background-clip: text; color: transparent;
  }
  .amount .sub { font-size: 20px; font-weight: 500; color: #8a96b8; margin-top: 4px; letter-spacing: 0; }
  .grid { margin-top: 34px; display: flex; gap: 56px; }
  .field .k { font-size: 13px; letter-spacing: .12em; text-transform: uppercase; color: #7b88aa; }
  .field .v { font-size: 20px; font-weight: 600; margin-top: 6px; color: #eaf0ff; }
  .foot {
    position: absolute; left: 44px; right: 44px; bottom: 30px;
    display: flex; align-items: center; justify-content: space-between;
    font-size: 13px; color: #6c7897;
  }
  .chip {
    background: rgba(255,255,255,0.05); padding: 6px 12px; border-radius: 8px;
    font-family: ui-monospace, Menlo, monospace; color: #9fb0d6;
  }
</style>
</head>
<body>
  <div class="card">
    <div class="top">
      <div class="brand">
        <div class="logo">💸</div>
        <div class="t">Payment&nbsp;Request</div>
      </div>
      <div class="pill">⛽ Gas sponsored</div>
    </div>
    <div class="amount">
      ${amountStr}
      <div class="sub">from Treasury</div>
    </div>
    <div class="grid">
      <div class="field"><div class="k">To</div><div class="v">${esc(d.supplierName)}</div></div>
      <div class="field"><div class="k">Network</div><div class="v">${esc(d.network)}</div></div>
      <div class="field"><div class="k">Next step</div><div class="v">${esc(d.next.slice(0, 24))}</div></div>
    </div>
    <div class="foot">
      <div>Base Sepolia · notSlack</div>
      <div class="chip">${esc(d.requestId.slice(0, 8))}&hellip;</div>
    </div>
  </div>
</body>
</html>`;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
