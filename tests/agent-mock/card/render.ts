/**
 * card/render.ts — turn the HTML card into a PNG Buffer.
 *
 * Uses node-html-to-image (headless Chromium). We render with a transparent
 * background and size the viewport to the card, so the PNG crops tight.
 */

import nodeHtmlToImage from "node-html-to-image";
import { paymentCardHtml, type CardData } from "./template.js";
import { swapCardHtml, type SwapCardData } from "./swap-template.js";

// In a container we install a system Chromium and point Puppeteer at it via
// PUPPETEER_EXECUTABLE_PATH. Locally the env is unset, so Puppeteer uses its own
// bundled Chromium — local dev is unchanged.
const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH || undefined;

export async function renderPaymentCard(data: CardData): Promise<Buffer> {
  const image = (await nodeHtmlToImage({
    html: paymentCardHtml(data),
    type: "png",
    transparent: true,
    puppeteerArgs: {
      ...(executablePath ? { executablePath } : {}),
      // --no-sandbox is needed in many local/CI environments
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
      defaultViewport: { width: 680, height: 360, deviceScaleFactor: 2 },
    },
  })) as Buffer;
  return image;
}

export async function renderSwapCard(data: SwapCardData): Promise<Buffer> {
  const image = (await nodeHtmlToImage({
    html: swapCardHtml(data),
    type: "png",
    transparent: true,
    puppeteerArgs: {
      ...(executablePath ? { executablePath } : {}),
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
      defaultViewport: { width: 640, height: 470, deviceScaleFactor: 2 },
    },
  })) as Buffer;
  return image;
}
