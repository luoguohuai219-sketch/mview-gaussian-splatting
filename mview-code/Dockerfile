# 阿里云 SAE 部署用（镜像部署）
# 构建：docker build -t your-registry/jiyilifang-prod:v2.10.81 .
# 推送：docker push your-registry/jiyilifang-prod:v2.10.81
FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
EXPOSE 8081
ENV NODE_ENV=production
CMD ["node", "server.js"]
