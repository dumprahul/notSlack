# Slack-native treasury operations — design

## Intent & why
Expand the mock Slack agent (`tests/agent-mock`) from "payments only" to the
full treasury-ops feature set shown in the hackathon deck: swaps, pending view,
history, alongside the existing payment/balances/approve flows. Still all mocks
(no real money, no real Uniswap, mock LLM) — the goal is a convincing demo and a
clean seam for the real Uniswap API later.

## Goals
- Add **swap** as a first-class action, mirroring the payment flow (its own
  backend fn, tool, approval, card). This is the "swap point #1" for real Uniswap.
- Add **pending** and **history** reads (backend fns already exist; wire them
  through tool → mock-model intent → Block Kit render).
- Swap entry = **Block Kit modal** (native Slack popup: From/To token + amount),
  Approach A: `swap` → modal → swap card → Approve/Cancel.
- Swap modal is **dynamically pre-filled** from the user's request: the mock-model
  parses `swap <amount> <from> to <to>` and passes those as the modal's initial
  values (From/To/amount). Bare `swap` opens the modal empty/on defaults. One path
  always: parsing pre-fills the modal, it never skips to the card.
- Swap confirm card = **Uniswap-styled image** (Sell/Buy boxes, pink accent,
  mock rate). Fall back to the existing dark payment-card style if it reads badly.

## Non-goals / anti-goals
- No real pricing — mock quote from a hardcoded rate table.
- No interactive swap *widget* inside a Slack message (impossible; Slack renders
  Block Kit + flat images only). Live typing/dropdown quoting is the future web
  dashboard, out of scope here.
- Don't touch the payment flow's behavior; swap is parallel, not a rewrite.
- No real Claude yet (mock-model stays; swap point #2 untouched).

## Constraints
- Personal project: project-local `.npmrc` → public npm; never touch SAP config.
- Slack message surface = Block Kit + images only. Modals are a separate surface
  (popup) and CAN hold inputs (token selects, amount field).
- Keep the 4-layer seam clean: backend fn → tool → mock-model intent → graph
  result → Slack render. Replacing a backend body must not touch the agent.

## Approaches considered
- **Swap flow — A (CHOSEN): modal composes, card confirms.** `@bot swap` opens a
  Block Kit modal (From token, To token, amount) → submit → post Uniswap-styled
  swap card + Approve/Cancel. Natural home for the modal; strongest demo beat.
- Swap flow — B (rejected): one-shot parse (`swap 1 ETH to USDC` → card), modal
  only as optional Edit. Less code but modal becomes a side feature.
- Swap card — Uniswap-styled (CHOSEN, with fallback) vs. reuse dark payment card.
  Try the branded look; fall back to dark card if it doesn't land.

## Build order (sliced, test each)
1. **Pending + history reads** — `get_pending` / `get_history` tools + mock-model
   intents + Block Kit list render in app.ts. (Backend fns already exist.)
2. **Swap backend + tool** — `createSwap({fromToken,toToken,amount})` → pending
   `swap` tx; mock rate table for the quote; `swap`/`convert`/`trade` intent.
3. **Swap card** — Uniswap-styled PNG (Sell/Buy, pink, mock rate), Approve/Cancel.
4. **Swap modal** — Block Kit modal (From/To selects + amount input); `swap`
   opens it; on submit, run the swap tool → post the card.

## Left to the builder
- Exact token list for the modal selects (start: ETH, USDC, DAI, WETH).
- Mock rate table values (plausible, e.g. 1 ETH ≈ 3,200 USDC).
- Card dimensions/exact styling (match the Uniswap screenshot's spirit).
