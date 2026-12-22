# Production multi-stage Dockerfile for AutoLine
FROM node:20-alpine AS build-frontend
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN BASE_URL=/ npm run build

FROM node:20-alpine AS runtime
WORKDIR /app
COPY backend/package*.json ./backend/
RUN cd backend && npm ci --omit=dev
COPY backend/ ./backend/
COPY database_schema.sql ./
COPY --from=build-frontend /app/frontend/dist ./frontend/dist

WORKDIR /app/backend
ENV PORT=8080
ENV NODE_ENV=production
EXPOSE 8080

CMD ["node", "server.js"]
