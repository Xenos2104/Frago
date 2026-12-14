FROM node:24-alpine AS build

WORKDIR /app

# Node 24 自带 corepack，用它启动 pnpm，不在镜像里额外固定 pnpm 版本
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

COPY package.json pnpm-lock.yaml ./
RUN corepack pnpm install --frozen-lockfile

COPY . .
RUN NODE_ENV=production corepack pnpm exec rspack build -c rspack.config.ts

WORKDIR /app/server
RUN corepack pnpm install --prod --frozen-lockfile

FROM node:24-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0 \
    FRAGO_WEB_DIR=/app/web \
    FRAGO_DATA_DIR=/data

COPY --from=build /app/dist /app/web
COPY --from=build /app/server /app/server

WORKDIR /app/server
EXPOSE 8787
CMD ["node", "src/index.ts"]
