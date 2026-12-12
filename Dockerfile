FROM node:24-alpine
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY . .
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=4s --start-period=10s --retries=4 \
  CMD node -e "const opts={host:'127.0.0.1',port:3000,path:'/health',headers:{Host:new URL(process.env.APP_ORIGIN).host}};require('node:http').get(opts,res=>process.exit(res.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node","app.js"]
