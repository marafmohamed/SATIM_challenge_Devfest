FROM node:22-alpine AS base
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

EXPOSE 4000
CMD ["sh", "-c", "npm run db:migrate && npm run db:seed && exec node dist/main.js"]
