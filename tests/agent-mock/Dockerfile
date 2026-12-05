# agent-mock — always-on Slack bot (Socket Mode) with Chromium for card rendering.
#
# We install a SYSTEM Chromium and point Puppeteer at it (PUPPETEER_EXECUTABLE_PATH),
# and skip Puppeteer's own Chromium download — reliable on Linux containers.

FROM node:20-slim

# Chromium + the shared libraries headless Chrome needs on Debian slim.
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    ca-certificates \
    fonts-liberation \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libgbm1 \
    libgtk-3-0 \
    libnspr4 \
    libnss3 \
    libx11-6 \
    libxcomposite1 \
    libxdamage1 \
    libxext6 \
    libxfixes3 \
    libxrandr2 \
    libxkbcommon0 \
    wget \
  && rm -rf /var/lib/apt/lists/*

# Don't download Puppeteer's bundled Chromium; use the apt one above.
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
# Force the public npm registry inside the build (the project .npmrc is gitignored).
ENV NPM_CONFIG_REGISTRY=https://registry.npmjs.org/

WORKDIR /app

# Install deps first (better layer caching). Copy lockfile + manifest only.
COPY package.json package-lock.json ./
RUN npm ci

# Copy the rest of the app.
COPY . .

# Socket Mode holds an outbound WebSocket to Slack — no port to expose.
CMD ["npm", "start"]
