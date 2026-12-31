# The console, a single-page application from a package of its own (console/), which the platform
# serves under /console (docs/architecture.md). Its page holds the place for the nonce that the
# platform's content security policy needs, and the platform stops without it.
FROM node:24-slim AS console
WORKDIR /console
COPY console/package.json console/package-lock.json ./
RUN npm ci
COPY console/tsconfig.json console/rsbuild.config.ts console/index.html ./
COPY console/build ./build
COPY console/public ./public
COPY console/src ./src
RUN npm run build && grep -q __CSP_NONCE__ dist/index.html

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
# The bridge does no end-to-end encryption, but the Matrix SDK loads the native library of its crypto
# package as soon as it is imported, so the image holds it, and that package's install script
# downloads it from a GitHub release without a check. The build stops when the file is not the one
# that docker/matrix-sdk-crypto.sha256 lists for its architecture.
COPY docker/check-native-library.sh docker/matrix-sdk-crypto.sha256 /tmp/native-library/
RUN bash /tmp/native-library/check-native-library.sh \
  node_modules/@matrix-org/matrix-sdk-crypto-nodejs /tmp/native-library/matrix-sdk-crypto.sha256
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
# The image runs Node alone: what installs packages would only bring the advisories of its own. Its
# user runs the programs that are left, and reads none: Linux then keeps the settings and the memory
# of each process from the others of that user, as the platform and its bridges are (ADR 0015). The
# scripts stay readable, since what runs them reads them.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-v* /usr/local/bin/npm /usr/local/bin/npx \
  /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg \
  && find /usr/bin /usr/sbin /usr/local/bin -type f -perm -001 -exec sh -c \
    'for program; do if head -c 4 "$program" | grep -q "^.ELF"; then chmod 0711 "$program"; fi; done' \
    sh {} +
# No signal opens Node's debugger, which would give them away too.
ENV NODE_ENV=production NODE_OPTIONS=--disable-sigusr1
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY drizzle-notification-service ./drizzle-notification-service
COPY drizzle-platform ./drizzle-platform
# The Teams app package's icons, which its command writes with the manifest
COPY teams-app/color.png teams-app/outline.png ./teams-app/
# The built console, where the platform looks for it (CONSOLE_DIR defaults to ./console)
COPY --from=console /console/dist ./console
USER 10000:10000
EXPOSE 8080 9464
# The bridge; the notification service runs from the same image with
# node --import ./dist/notification-service/instrument.js dist/notification-service/main.js
# and the platform, which runs the bridges as processes of its own, with
# node --import ./dist/platform/instrument.js dist/platform/main.js
CMD ["node", "--import", "./dist/instrument.js", "dist/main.js"]
