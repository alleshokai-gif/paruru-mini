FROM node:24.22.1-bookworm-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --ignore-scripts --no-audit --no-fund; \
    else npm install --omit=dev --ignore-scripts --no-audit --no-fund; fi
COPY server.js app.js contracts.js storage.js auth.js ./
USER node
EXPOSE 8080
CMD ["node", "server.js"]
