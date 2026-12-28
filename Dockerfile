FROM node:24-bookworm-slim AS client
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY public public
COPY src src
COPY index.html tsconfig*.json vite.config.ts ./
COPY netlify/functions/*.mjs netlify/functions/
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM python:3.12-slim-bookworm
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY cloud/requirements.txt cloud/requirements.lock cloud/
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 curl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir -r cloud/requirements.lock && useradd -m -u 10001 artha
COPY --from=client /usr/local/bin/node /usr/local/bin/node
COPY --from=client /app/node_modules /app/node_modules
COPY --from=client /app/dist /app/dist
COPY --from=client /app/netlify/functions /app/netlify/functions
COPY cloud/ cloud/
USER artha
EXPOSE 8000
CMD ["sh","-c","exec uvicorn cloud.app:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers"]
