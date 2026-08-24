# ---- زعيم الحارة ----
FROM node:20-alpine

WORKDIR /app

# ثبّت الاعتماديات أولاً للاستفادة من طبقات الكاش
COPY package*.json ./
RUN npm ci --omit=dev

# ثم انسخ بقية المشروع
COPY . .

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "server/index.js"]
