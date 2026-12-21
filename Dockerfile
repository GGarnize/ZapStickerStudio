FROM nginx:stable-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce

ENV PORT=8080
ENV NGINX_ENVSUBST_FILTER=^PORT$

RUN rm -f /etc/nginx/conf.d/default.conf /usr/share/nginx/html/index.html /usr/share/nginx/html/50x.html
COPY hosting/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY desktop/dist/web-production/ /usr/share/nginx/html/

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -q -O /dev/null "http://127.0.0.1:$PORT/healthz" || exit 1
