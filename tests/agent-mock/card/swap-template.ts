/**
 * card/swap-template.ts — HTML/CSS for the Uniswap-styled SWAP card image.
 *
 * Mirrors the Uniswap swap widget: a "Sell" box and a "Buy" box stacked with a
 * down-arrow between them, a pink accent, and a rate line. Rasterized to PNG by
 * node-html-to-image (static image — no live inputs; the interactive version is
 * the Block Kit modal + the future web dashboard).
 */

import { fmtAmount } from "../backend/treasury.js";

export type SwapCardData = {
  fromToken: string;
  toToken: string;
  amount: number;
  quote: number; // estimated output
  txId: string;
};

export function swapCardHtml(d: SwapCardData): string {
  const sell = fmtAmount(d.amount);
  const buy = fmtAmount(d.quote);
  const rate = fmtAmount(d.quote / (d.amount || 1));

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
    width: 640px; height: 470px;
    border-radius: 28px;
    padding: 28px;
    position: relative; overflow: hidden;
    color: #f5f6fb;
    background:
      radial-gradient(800px 300px at 90% -10%, rgba(252,74,191,0.22), transparent 60%),
      linear-gradient(160deg, #13131a 0%, #0d0d12 100%);
    border: 1px solid rgba(255,255,255,0.07);
  }
  .box {
    background: #1b1b22;
    border: 1px solid rgba(255,255,255,0.05);
    border-radius: 22px;
    padding: 22px 24px;
    position: relative;
  }
  .top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .logo {
    width: 44px; height: 44px; border-radius: 12px;
    background: linear-gradient(135deg, #fc4abf, #8b5cf6);
    display: flex; align-items: center; justify-content: center;
    font-size: 22px;
  }
  .brand .t { font-size: 15px; letter-spacing: .14em; text-transform: uppercase; color: #a79ab6; }
  .pill {
    font-size: 12px; letter-spacing: .08em; text-transform: uppercase;
    color: #c7f9e9; background: rgba(16,185,129,0.14);
    border: 1px solid rgba(16,185,129,0.35);
    padding: 7px 14px; border-radius: 999px;
  }
  .box .label { font-size: 17px; color: #8a8a96; margin-bottom: 10px; }
  .row { display: flex; align-items: center; justify-content: space-between; }
  .num { font-size: 44px; font-weight: 600; letter-spacing: -0.5px; }
  .num.muted { color: #cfd0d8; }
  .pill {
    display: flex; align-items: center; gap: 8px;
    background: #26262e; border-radius: 999px; padding: 8px 14px 8px 10px;
    font-size: 20px; font-weight: 600;
  }
  .pill .coin {
    width: 30px; height: 30px; border-radius: 50%;
    display: flex; align-items: center; justify-content: center;
    font-size: 13px; font-weight: 700; color: #fff;
  }
  .coin.ETH, .coin.WETH { background: linear-gradient(135deg,#627eea,#8aa0f2); }
  .coin.USDC { background: #2775ca; }
  .coin.USDT { background: #26a17b; }
  .coin.DAI  { background: #f5ac37; color:#3b2c00; }
  .caret { color:#8a8a96; font-size: 15px; }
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
      <div class="pill">⛽ Gas sponsored</div>
    </div>

    <div class="box">
      <div class="label">Sell</div>
      <div class="row">
        <div class="num">${sell}</div>
        <div class="pill"><span class="coin ${esc(d.fromToken)}">${initials(d.fromToken)}</span>${esc(d.fromToken)}<span class="caret">▾</span></div>
      </div>
      <div class="fiat">Treasury balance</div>
    </div>

    <div class="arrow">↓</div>
    <div class="gap"></div>

    <div class="box">
      <div class="label">Buy</div>
      <div class="row">
        <div class="num muted">~${buy}</div>
        <div class="pill"><span class="coin ${esc(d.toToken)}">${initials(d.toToken)}</span>${esc(d.toToken)}<span class="caret">▾</span></div>
      </div>
      <div class="rate">
        <span>1 ${esc(d.fromToken)} ≈ ${rate} ${esc(d.toToken)}</span>
        <span class="g">Est. ~2s</span>
      </div>
    </div>

    <div class="foot">
      <div>🧪 Mock quote — no real funds move</div>
      <div class="chip">${esc(d.txId)}</div>
    </div>
  </div>
</body>
</html>`;
}

function initials(token: string): string {
  return token.slice(0, 1).toUpperCase();
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
