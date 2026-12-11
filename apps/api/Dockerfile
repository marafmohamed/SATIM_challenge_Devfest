FROM node:22-alpine AS base
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

EXPOSE 4000
CMD ["sh", "-c", "npx drizzle-kit push --force && npx tsx src/db/seed.ts && node dist/main.js"]
