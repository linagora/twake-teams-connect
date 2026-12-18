FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY drizzle-notification-service ./drizzle-notification-service
COPY drizzle-platform ./drizzle-platform
# The Teams app package's icons, which its command writes with the manifest
COPY teams-app/*.png ./teams-app/
USER 10000:10000
EXPOSE 8080 9464
# The bridge; the notification service runs from the same image with
# node --import ./dist/notification-service/instrument.js dist/notification-service/main.js
# and the platform, which runs the bridges as processes of its own, with
# node --import ./dist/platform/instrument.js dist/platform/main.js
CMD ["node", "--import", "./dist/instrument.js", "dist/main.js"]
