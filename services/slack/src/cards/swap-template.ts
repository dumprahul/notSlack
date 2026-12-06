/**
 * cards/swap-template.ts — HTML/CSS for the swap card image.
 *
 * Uniswap-widget style: Sell box / arrow / Buy box, pink accent, rate line.
 * Rasterized to PNG by node-html-to-image. 640×470 viewport.
 */

export type SwapCardData = {
  fromToken: string;
  toToken: string;
  amountIn: string;
  amountOut: string;
  requestId: string;
  next: string;
};

export function swapCardHtml(d: SwapCardData): string {
  const rate = rateStr(d.amountIn, d.amountOut);
  return /* html */ `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 640px; height: 470px; }
  body {
    font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    background: transparent;
  }
  .card {
    width: 640px; height: 470px; border-radius: 28px; padding: 28px;
    position: relative; overflow: hidden; color: #f5f6fb;
    background:
      radial-gradient(800px 300px at 90% -10%, rgba(252,74,191,0.22), transparent 60%),
      linear-gradient(160deg, #13131a 0%, #0d0d12 100%);
    border: 1px solid rgba(255,255,255,0.07);
  }
  .box {
    background: #1b1b22; border: 1px solid rgba(255,255,255,0.05);
    border-radius: 22px; padding: 22px 24px; position: relative;
  }
  .top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .logo {
    width: 44px; height: 44px; border-radius: 12px;
    background: linear-gradient(135deg, #fc4abf, #8b5cf6);
    display: flex; align-items: center; justify-content: center; font-size: 22px;
  }
  .brand .t { font-size: 15px; letter-spacing: .14em; text-transform: uppercase; color: #a79ab6; }
  .status-pill {
    font-size: 12px; letter-spacing: .08em; text-transform: uppercase;
    color: #c7f9e9; background: rgba(16,185,129,0.14);
    border: 1px solid rgba(16,185,129,0.35); padding: 7px 14px; border-radius: 999px;
  }
  .box .label { font-size: 17px; color: #8a8a96; margin-bottom: 10px; }
  .row { display: flex; align-items: center; justify-content: space-between; }
  .num { font-size: 44px; font-weight: 600; letter-spacing: -0.5px; }
  .num.muted { color: #cfd0d8; }
  .token-pill {
    display: flex; align-items: center; gap: 8px;
    background: #26262e; border-radius: 999px; padding: 8px 14px 8px 10px;
    font-size: 20px; font-weight: 600;
  }
  .coin {
    width: 30px; height: 30px; border-radius: 50%;
    display: flex; align-items: center; justify-content: center;
    font-size: 13px; font-weight: 700; color: #fff;
  }
  .coin.ETH, .coin.WETH { background: linear-gradient(135deg,#627eea,#8aa0f2); }
  .coin.USDC { background: #2775ca; }
  .coin.USDT { background: #26a17b; }
  .coin.DAI  { background: #f5ac37; color:#3b2c00; }
  .fiat { font-size: 15px; color:#6b6b78; margin-top: 8px; }
  .arrow {
    width: 44px; height: 44px; border-radius: 13px;
    background: #1b1b22; border: 4px solid #0d0d12;
    display: flex; align-items: center; justify-content: center;
    font-size: 20px; color:#cfd0d8;
    position: absolute; left: 50%; transform: translateX(-50%);
    margin-top: -22px; z-index: 2;
  }
  .gap { height: 8px; }
  .rate {
    display:flex; align-items:center; justify-content:space-between;
    margin-top: 16px; font-size: 15px; color:#8a8a96;
  }
  .rate .g { color:#9be7c4; }
  .foot {
    position:absolute; left:28px; right:28px; bottom:18px;
    display:flex; align-items:center; justify-content:space-between;
    font-size: 13px; color:#5c5c68;
  }
  .chip { background: rgba(255,255,255,0.05); padding:6px 12px; border-radius:8px; font-family: ui-monospace, Menlo, monospace; color:#9a9aa8; }
</style>
</head>
<body>
  <div class="card">
    <div class="top">
      <div class="brand">
        <div class="logo">🔄</div>
        <div class="t">Swap&nbsp;Request</div>
      </div>
      <div class="status-pill">⛽ Gas sponsored</div>
    </div>
    <div class="box">
      <div class="label">Sell</div>
      <div class="row">
        <div class="num">${esc(d.amountIn)}</div>
        <div class="token-pill"><span class="coin ${esc(d.fromToken)}">${esc(d.fromToken.slice(0,1))}</span>${esc(d.fromToken)}</div>
      </div>
      <div class="fiat">Treasury balance</div>
    </div>
    <div class="arrow">↓</div>
    <div class="gap"></div>
    <div class="box">
      <div class="label">Buy</div>
      <div class="row">
        <div class="num muted">~${esc(d.amountOut)}</div>
        <div class="token-pill"><span class="coin ${esc(d.toToken)}">${esc(d.toToken.slice(0,1))}</span>${esc(d.toToken)}</div>
      </div>
      <div class="rate">
        <span>1 ${esc(d.fromToken)} ≈ ${rate} ${esc(d.toToken)}</span>
        <span class="g">${esc(d.next.slice(0, 30))}</span>
      </div>
    </div>
    <div class="foot">
      <div>Base Sepolia · notSlack</div>
      <div class="chip">${esc(d.requestId.slice(0, 8))}&hellip;</div>
    </div>
  </div>
</body>
</html>`;
}

function rateStr(amountIn: string, amountOut: string): string {
  const a = parseFloat(amountIn.replace(/,/g, ""));
  const b = parseFloat(amountOut.replace(/,/g, ""));
  if (!a || !b) return "—";
  const r = b / a;
  return r >= 1000 ? r.toLocaleString(undefined, { maximumFractionDigits: 2 })
       : r >= 1    ? r.toLocaleString(undefined, { maximumFractionDigits: 4 })
       :              r.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
