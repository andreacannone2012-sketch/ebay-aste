FROM node:22-alpine
RUN apk add --no-cache tzdata
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dependencies
COPY server.js ./
COPY public ./public
ENV PORT=8080 DATA_DIR=/data TZ=Europe/Rome
VOLUME /data
EXPOSE 8080
CMD ["node","server.js"]
