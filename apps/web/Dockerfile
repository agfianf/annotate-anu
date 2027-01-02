# syntax=docker/dockerfile:1

# Dependencies, shared by the development server and the build
FROM oven/bun:1.5.0-slim AS deps

WORKDIR /app

# Puppeteer is only for the browser tests, which run on the host. Skip its Chrome download.
ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY package.json bun.lock ./

# Exactly what bun.lock names. Downloads stay in a cache of the builder.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

# Development
FROM deps AS development

# Without this the dev image has no application code and only works when docker-compose bind-mounts the source over /app. Baking it in makes the default run self-contained; mount the source in an override for hot-reload.
COPY . .

# For `make docker-clean`, which removes old images by this label
LABEL com.annotateanu.app=true

EXPOSE 5173

CMD ["bun", "run", "dev", "--host", "0.0.0.0"]

# Typecheck and build the application
FROM deps AS builder

# Empty: the page calls the address it came from, and nginx passes the calls on. So the image works under any host name, and the browser need not ask before every call whether another address allows it, which doubles the wait. Build args can name other addresses.
ARG VITE_SAM3_API_URL=
ARG VITE_CORE_API_URL=
ARG VITE_ENV=production
# Shown in the menu and in the browser tab, such as DEV. Empty for the real one.
ARG VITE_DEPLOYMENT_LABEL=

ENV VITE_SAM3_API_URL=$VITE_SAM3_API_URL
ENV VITE_CORE_API_URL=$VITE_CORE_API_URL
ENV VITE_ENV=$VITE_ENV
ENV VITE_DEPLOYMENT_LABEL=$VITE_DEPLOYMENT_LABEL

COPY . .

RUN bun run build

# Production - Serve with Nginx. The slim variant leaves out modules that nginx.conf does not use
FROM nginx:alpine-slim AS production

COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

LABEL com.annotateanu.app=true

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
