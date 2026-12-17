FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@10.26.1 --activate

WORKDIR /app

# --- Dependency layer (cached unless the lockfile changes) ---
# `pnpm fetch` populates the local store from pnpm-lock.yaml alone, so editing
# application source never busts this layer. On Railway that turns most rebuilds
# into a fast relink + build instead of a full dependency re-download.
COPY pnpm-lock.yaml .npmrc ./
RUN pnpm fetch

# --- Workspace manifests + source, installed from the fetched store ---
COPY package.json pnpm-workspace.yaml tsconfig.json tsconfig.base.json ./
COPY artifacts ./artifacts
COPY lib ./lib
COPY scripts ./scripts
COPY supabase ./supabase

RUN pnpm install --frozen-lockfile --prefer-offline

# Temporary checkout rehearsal, never attached to the production service.
ENV NODE_ENV=production PORT=5000 QA_BIND=external
EXPOSE 5000
CMD ["node","--import","./scripts/node_modules/tsx/dist/loader.mjs","scripts/stripe-acceptance.mjs"]
