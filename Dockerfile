FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    YUANXUAN_DATA_DIR=/data \
    YUANXUAN_DISABLE_MDNS=1

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY public ./public

RUN mkdir -p /data && chown -R node:node /data /app

USER node
EXPOSE 8787
VOLUME ["/data"]

CMD ["node", "src/server.mjs"]
