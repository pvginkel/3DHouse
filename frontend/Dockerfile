# Multi-stage build for React frontend with NGINX deployment.
# The build image (DockerImages, modern-app-frontend-build) carries Node, curl
# and corepack; corepack runs the pnpm that package.json's packageManager names.
#
# The build context is the repository's root, not frontend/: the site serves the
# house, model/ at the root, and the build reads it from ../model as in the
# repository (the root .dockerignore keeps everything else out).
FROM registry:5000/modern-app-frontend-build AS build

# The Jenkins build cache; pass --build-arg BUILD_CACHE_URL=... if it moves.
ARG BUILD_CACHE_URL

# Set working directory
WORKDIR /app/frontend

# Copy package files for dependency caching
COPY frontend/package.json frontend/pnpm-lock.yaml ./

# Restore the pnpm store from the build cache, keyed on the lockfile (the CI
# suite run uploads it after a miss; a miss only costs time), then install.
RUN STORE="$(pnpm store path)" && mkdir -p "$STORE" && \
    { curl -sSf "${BUILD_CACHE_URL:-http://build-cache.jenkins-prd.svc.cluster.local}/pnpm-$(sha256sum pnpm-lock.yaml | cut -d' ' -f1).tgz" \
        | tar -xzf - -C "$STORE" || echo "No pnpm store in the build cache"; } && \
    pnpm install --frozen-lockfile

# Copy source code, configuration files, and cached OpenAPI schema, and the
# house beside them
COPY frontend/ ./
COPY model/ ../model/

# Build the application (uses cached schema)
RUN pnpm build

# Production stage with NGINX
FROM nginx:alpine AS production

# Copy custom NGINX configuration and proxy snippet
COPY frontend/nginx.conf /etc/nginx/nginx.conf
RUN mkdir -p /etc/nginx/snippets
COPY frontend/snippets/proxy.conf /etc/nginx/snippets/proxy.conf

# Copy built static assets from build stage
COPY --from=build /app/frontend/dist /usr/share/nginx/html

# Expose port 5173
EXPOSE 5173

# Start NGINX
CMD ["nginx", "-g", "daemon off;"]
