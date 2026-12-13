FROM node:22-alpine
RUN apk add --no-cache tzdata chromium nss freetype harfbuzz ca-certificates ttf-freefont
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dependencies
COPY server.js ./
COPY public ./public
ENV PORT=8080 DATA_DIR=/data TZ=Europe/Rome CHROME_BIN=/usr/bin/chromium PUPPETEER_SKIP_DOWNLOAD=true
VOLUME /data
EXPOSE 8080
CMD ["node","server.js"]
