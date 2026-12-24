FROM node:24-bookworm-slim
WORKDIR /opt/isolated
RUN npm install --ignore-scripts --no-fund --no-audit @electric-sql/pglite@0.3.14 && touch app-api.js funding-api.js stock-internal-engine.js
COPY soak.cjs futures-internal-engine.js settlement-core.js hts-risk.js ./
USER node
CMD ["node","soak.cjs"]
