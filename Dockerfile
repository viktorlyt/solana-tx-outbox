FROM node:24-slim AS builder

WORKDIR /app
COPY package.json package-lock.json tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm ci && npm run build

WORKDIR /app/examples/transfer-demo
COPY examples/transfer-demo/package.json examples/transfer-demo/package-lock.json examples/transfer-demo/tsconfig.json ./
COPY examples/transfer-demo/src ./src
RUN npm ci && npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/examples/transfer-demo/package.json ./examples/transfer-demo/package.json
COPY --from=builder /app/examples/transfer-demo/dist ./examples/transfer-demo/dist
COPY --from=builder /app/examples/transfer-demo/node_modules ./examples/transfer-demo/node_modules

CMD ["node", "examples/transfer-demo/dist/live-demo.js"]
