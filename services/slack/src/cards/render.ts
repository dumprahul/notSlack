/**
 * cards/render.ts — Chromium renderer (node-html-to-image).
 *
 * PUPPETEER_EXECUTABLE_PATH points to system Chromium in containers.
 * Unset locally → Puppeteer uses its own bundled binary.
 */

import nodeHtmlToImage from "node-html-to-image";
import { paymentCardHtml, type PaymentCardData } from "./payment-template.js";
import { swapCardHtml, type SwapCardData } from "./swap-template.js";

const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH || undefined;

const baseArgs = ["--no-sandbox", "--disable-setuid-sandbox"];

export async function renderPaymentCard(data: PaymentCardData): Promise<Buffer> {
  return (await nodeHtmlToImage({
    html: paymentCardHtml(data),
    type: "png",
    transparent: true,
    puppeteerArgs: {
      ...(executablePath ? { executablePath } : {}),
      args: baseArgs,
      defaultViewport: { width: 680, height: 360, deviceScaleFactor: 2 },
    },
  })) as Buffer;
}

export async function renderSwapCard(data: SwapCardData): Promise<Buffer> {
  return (await nodeHtmlToImage({
    html: swapCardHtml(data),
    type: "png",
    transparent: true,
    puppeteerArgs: {
      ...(executablePath ? { executablePath } : {}),
      args: baseArgs,
      defaultViewport: { width: 640, height: 470, deviceScaleFactor: 2 },
    },
  })) as Buffer;
}
