# syntax=docker/dockerfile:1
# Imagen del backend (Node.js 22 LTS sobre Alpine: liviana)
FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

# 1) Dependencias primero (aprovecha la caché de Docker)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# 2) Certificado oficial de Amazon RDS para conexiones TLS verificadas
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/certs/rds-global-bundle.pem

# 3) Código de la aplicación
COPY --chown=node:node . .

# Seguridad: no ejecutar como root
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1

CMD ["node", "server.js"]
