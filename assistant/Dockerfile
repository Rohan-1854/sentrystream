# Not Alpine: the model libraries are built for glibc.
FROM node:24-slim AS build
ENV NODE_LLAMA_CPP_SKIP_DOWNLOAD=true ONNXRUNTIME_NODE_INSTALL_CUDA=skip
WORKDIR /app
COPY assistant/package.json assistant/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY assistant/tsconfig*.json ./
COPY assistant/src ./src
# The models run on the processor, so the graphics card builds are left out.
RUN npm run build && npm prune --omit=dev \
 && rm -rf node_modules/@node-llama-cpp/*cuda* node_modules/@node-llama-cpp/*vulkan* \
 && find node_modules -path '*onnxruntime-node/bin/*' \( -name darwin -o -name win32 \) -prune -exec rm -rf {} +

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
CMD ["node", "dist/main.js"]
