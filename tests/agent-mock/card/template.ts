/**
 * card/template.ts — the HTML/CSS for the "premium" payment card image.
 *
 * This is designed as a self-contained HTML document that node-html-to-image
 * rasterizes to a PNG. All styling is inline/in a <style> so there are no
 * external assets to load. We size the body to the card exactly so the PNG
 * crops tight (no white margin).
 *
 * NOTE: this is a STATIC image — no tilt/shaders (that needs a real browser,
 * i.e. the future web dashboard). This is just a prettier static card than
 * Slack's native blocks.
 */

export type CardData = {
  recipientLabel: string; // display name (resolved, not a raw <@U..> token)
  amount: number;
  token: string;
  network: string;
  txId: string;
};

export function paymentCardHtml(d: CardData): string {
  const amountStr = `${d.amount.toLocaleString()} ${d.token}`;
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
    width: 680px;
    height: 360px;
    border-radius: 28px;
    padding: 40px 44px;
    position: relative;
    overflow: hidden;
    color: #e9edf6;
    background:
      radial-gradient(1200px 400px at 85% -10%, rgba(99,102,241,0.35), transparent 60%),
      radial-gradient(900px 500px at -10% 110%, rgba(16,185,129,0.22), transparent 55%),
      linear-gradient(135deg, #0a0e1a 0%, #111a33 55%, #0a0e1a 100%);
    border: 1px solid rgba(255,255,255,0.08);
  }
  /* subtle top sheen */
  .card::before {
    content: "";
    position: absolute; inset: 0;
    background: linear-gradient(180deg, rgba(255,255,255,0.06), transparent 30%);
    pointer-events: none;
  }
  .top { display: flex; align-items: center; justify-content: space-between; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .logo {
    width: 44px; height: 44px; border-radius: 12px;
    background: linear-gradient(135deg, #6366f1, #22d3ee);
    display: flex; align-items: center; justify-content: center;
    font-size: 24px;
  }
  .brand .t { font-size: 15px; letter-spacing: .14em; text-transform: uppercase; color: #9aa6c4; }
  .pill {
    font-size: 12px; letter-spacing: .08em; text-transform: uppercase;
    color: #c7f9e9; background: rgba(16,185,129,0.14);
    border: 1px solid rgba(16,185,129,0.35);
    padding: 7px 14px; border-radius: 999px;
  }
  .amount {
    margin-top: 40px;
    font-size: 64px; font-weight: 700; letter-spacing: -0.02em;
    background: linear-gradient(90deg, #ffffff, #c9d4ff);
    -webkit-background-clip: text; background-clip: text; color: transparent;
  }
  .amount .sub { font-size: 20px; font-weight: 500; color: #8a96b8; margin-top: 4px; letter-spacing: 0; }
  .grid {
    margin-top: 34px;
    display: flex; gap: 56px;
  }
  .field .k { font-size: 13px; letter-spacing: .12em; text-transform: uppercase; color: #7b88aa; }
  .field .v { font-size: 20px; font-weight: 600; margin-top: 6px; color: #eaf0ff; }
  .foot {
    position: absolute; left: 44px; right: 44px; bottom: 30px;
    display: flex; align-items: center; justify-content: space-between;
    font-size: 13px; color: #6c7897;
  }
  .foot .chip { background: rgba(255,255,255,0.05); padding: 6px 12px; border-radius: 8px; font-family: ui-monospace, Menlo, monospace; color: #9fb0d6; }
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
      <div class="field">
        <div class="k">To</div>
        <div class="v">${escapeHtml(d.recipientLabel)}</div>
      </div>
      <div class="field">
        <div class="k">Network</div>
        <div class="v">${escapeHtml(d.network)}</div>
      </div>
      <div class="field">
        <div class="k">Est. time</div>
        <div class="v">~2 seconds</div>
      </div>
    </div>

    <div class="foot">
      <div>🧪 Mock transaction — no real funds move</div>
      <div class="chip">${escapeHtml(d.txId)}</div>
    </div>
  </div>
</body>
</html>`;
}

// Prevent user-controlled strings from breaking the HTML.
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
