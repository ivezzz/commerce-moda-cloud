# syntax=docker/dockerfile:1
# Nginx oficial en versión "unprivileged": corre SIN root y escucha en el puerto 8080
FROM nginxinc/nginx-unprivileged:stable-alpine

# Valores por defecto (local). En Azure se sobrescribe BACKEND_URL.
ENV BACKEND_URL=http://backend:3000 \
    NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1

# La plantilla se convierte en /etc/nginx/conf.d/default.conf al arrancar
COPY templates/default.conf.template /etc/nginx/templates/default.conf.template
COPY public/ /usr/share/nginx/html/

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://localhost:8080/health || exit 1
