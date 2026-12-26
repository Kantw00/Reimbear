# The Reimbear image: the application, and the tool that encrypts backups.
#
# Build from the root of the repository: docker build --file infra/Dockerfile .

# Node.js 26.15.1 on Alpine 3.25, pinned by digest.
ARG NODE_IMAGE=node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

# Go 1.27.5 on Alpine, pinned by digest. It only builds age.
ARG GO_IMAGE=golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa

# --- age 1.4.0 (BSD-3-Clause), which encrypts and decrypts backups ---
# The source archive of the release, checked against the SHA-256 sum published with it. It holds its dependencies.
FROM scratch AS age-source
ADD --checksum=sha256:402c8a0881b9fa797334e4d3243ea3435885f64ef313c57fcbba962b7625ff3e \
    https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-source.tar.gz /age.tar.gz

# age is built here, not taken from its release, so that it carries the security fixes of the Go version above
# and not only those of the day it was released. The build runs on the machine's own architecture, for the target
# one, and without network.
FROM --platform=$BUILDPLATFORM ${GO_IMAGE} AS age
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
RUN --network=none --mount=type=bind,from=age-source,source=/age.tar.gz,target=/age.tar.gz \
    tar -xzf /age.tar.gz --strip-components=1 \
    && CGO_ENABLED=0 GOOS="$TARGETOS" GOARCH="$TARGETARCH" GOTOOLCHAIN=local GOFLAGS=-mod=vendor \
       go build -trimpath -ldflags='-s -w -X main.Version=v1.4.0' -o /out/bin/ ./cmd/age ./cmd/age-keygen \
    && find LICENSE vendor -name LICENSE -exec install -D -m 0644 {} /out/licenses/{} \; \
    && install -D -m 0644 /usr/local/go/LICENSE /out/licenses/go/LICENSE
# The notices of the image are made from the copies that the repository keeps, so these have to be the same.
RUN --network=none --mount=type=bind,source=infra/licences/age-1.4.0,target=/kept diff -r /kept /out/licenses

# --- Build: compile the API, gather its production dependencies, and build the web app ---
FROM ${NODE_IMAGE} AS build
WORKDIR /repo

# pnpm, at the version that package.json names.
COPY package.json ./
RUN npm install --global "$(node --print "require('./package.json').packageManager")"

# Dependencies are downloaded from the lockfile alone, so this layer is reused until the lockfile changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch

COPY . .
RUN pnpm install --frozen-lockfile --offline
RUN pnpm --filter '@reimbear/api...' build
RUN pnpm --filter @reimbear/api deploy --prod /out
# This also writes THIRD-PARTY-NOTICES.txt beside the web app, and fails when a licence text is missing.
RUN pnpm --filter '@reimbear/web...' build

# --- The image ---
FROM ${NODE_IMAGE}

LABEL org.opencontainers.image.title="Reimbear" \
      org.opencontainers.image.description="Open source expense management for European companies" \
      org.opencontainers.image.licenses="AGPL-3.0-only"

# The system packages get the security fixes published since the base image was built. Their versions are the
# one thing in this image that is not pinned: a pinned version would keep a known flaw until the next base image.
# The package managers are not needed to run the application. They would only add software to keep patched.
RUN apk upgrade --no-cache \
    && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
       /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

COPY --from=age /out/bin/ /usr/local/bin/
COPY --from=age /out/licenses/ /usr/share/licenses/age/

WORKDIR /app
COPY LICENSE ./
COPY --from=build /repo/apps/web/dist/THIRD-PARTY-NOTICES.txt ./
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
# The server serves the web app from the folder beside its entry file.
COPY --from=build /repo/apps/web/dist ./dist/web

# Where volumes are mounted. A new volume takes the owner and the mode of the folder it covers: the application (1000)
# writes its files, and the preview service (1001) makes a socket that the application reaches through its group.
RUN install -d -o 1000 -g 1000 -m 0700 /data/files \
    && install -d -o 1001 -g 1000 -m 0750 /run/preview

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

# The files above belong to root, so the application cannot change its own code.
USER 1000:1000
EXPOSE 3000
CMD ["node", "dist/main.js"]
