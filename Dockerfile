FROM node:24-alpine AS build

WORKDIR /app

# Node 24 自带 corepack，用它启动 pnpm，不在镜像里额外固定 pnpm 版本
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

COPY package.json pnpm-lock.yaml ./
RUN corepack pnpm install --frozen-lockfile

COPY . .
RUN NODE_ENV=production corepack pnpm exec rspack build -c rspack.config.ts

FROM nginx:1.30-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
