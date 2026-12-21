FROM node:24-bookworm-slim
WORKDIR /srv/ts
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && mkdir data && chown node:node data
COPY server.js history.js ./
USER node
EXPOSE 11000
CMD ["node","server.js"]
