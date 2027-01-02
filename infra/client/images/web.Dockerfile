# Site de QERP et serveur web. Une seule image pour tous les clients : l'adresse est posée au démarrage (web-demarrer.sh).
# Contexte : racine du dépôt.
FROM node:26.13.0-bookworm-slim AS construction
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG QERP_VERSION=
ENV VITE_QERP_API_URL=https://qerp-adresse.invalid VITE_QERP_VERSION=$QERP_VERSION
RUN npm run build

FROM nginx:1.29-alpine
COPY --from=construction /app/dist /opt/qerp/site
COPY infra/web/nginx.conf /opt/qerp/nginx.conf
COPY --chmod=755 infra/client/images/web-demarrer.sh /opt/qerp/demarrer.sh
ENTRYPOINT ["/opt/qerp/demarrer.sh"]
CMD []
