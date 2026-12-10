FROM node:22-alpine AS builder

WORKDIR /app

ARG VITE_API_URL
ARG VITE_APP_URL
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_PRINT_MODE
ARG VITE_QZ_TRAY_SCRIPT_URL
ARG VITE_QZ_SIGNATURE_ALGORITHM
ARG VITE_QZ_REMOTE_ENABLED
ARG VITE_QZ_REMOTE_HOST
ARG VITE_QZ_REMOTE_SECURE_PORT
ARG VITE_QZ_REMOTE_ANDROID_ONLY

ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_APP_URL=${VITE_APP_URL}
ENV VITE_SUPABASE_URL=${VITE_SUPABASE_URL}
ENV VITE_SUPABASE_ANON_KEY=${VITE_SUPABASE_ANON_KEY}
ENV VITE_PRINT_MODE=${VITE_PRINT_MODE}
ENV VITE_QZ_TRAY_SCRIPT_URL=${VITE_QZ_TRAY_SCRIPT_URL}
ENV VITE_QZ_SIGNATURE_ALGORITHM=${VITE_QZ_SIGNATURE_ALGORITHM}
ENV VITE_QZ_REMOTE_ENABLED=${VITE_QZ_REMOTE_ENABLED}
ENV VITE_QZ_REMOTE_HOST=${VITE_QZ_REMOTE_HOST}
ENV VITE_QZ_REMOTE_SECURE_PORT=${VITE_QZ_REMOTE_SECURE_PORT}
ENV VITE_QZ_REMOTE_ANDROID_ONLY=${VITE_QZ_REMOTE_ANDROID_ONLY}

ENV NPM_CONFIG_PRODUCTION=false
ENV NPM_CONFIG_OMIT=

COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --include=dev --no-audit --no-fund; else npm install --include=dev --no-audit --no-fund; fi

COPY . .

RUN test -f node_modules/.bin/vite

RUN npm run build

FROM nginx:1.27-alpine

ARG GIT_SHA
LABEL org.opencontainers.image.revision="${GIT_SHA}"

RUN set -eux; \
  cat > /etc/nginx/conf.d/default.conf <<'EOF'
server {
    listen 80;
    server_name _;

    root /usr/share/nginx/html;
    index index.html;

    client_max_body_size 30m;

    location ~* \.(js|css|png|jpg|jpeg|gif|svg|ico|webp|woff2?)$ {
        expires 7d;
        add_header Cache-Control "public, immutable";
        try_files $uri =404;
    }

    location ~ /\.(?!well-known) {
        deny all;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
EOF

COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
