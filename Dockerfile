FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build -w web

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=7848
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --ignore-scripts -w server
COPY server/src server/src
COPY --from=build /app/web/dist web/dist
# The forensics run log (runs.jsonl) is appended here; the node user owns it.
RUN mkdir -p /app/server/.data && chown node:node /app/server/.data
USER node
EXPOSE 7848
# Inside the container the server must listen on all interfaces; publish the port on loopback only
# (docker run -p 127.0.0.1:7848:7848 ...). The Host check still accepts only loopback names and LAB_ALLOWED_HOSTS.
ENV OBSRUN_BIND=0.0.0.0
HEALTHCHECK CMD node -e "fetch('http://127.0.0.1:7848/api/health').then(r=>r.json()).then(j=>process.exit(j.state==='broken'?1:0)).catch(()=>process.exit(1))"
CMD ["node", "server/src/index.js"]
