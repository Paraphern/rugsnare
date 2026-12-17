# RugSnare MCP server - image for the Docker MCP Catalog.
# Read-only agent tool: public drift-feed status + local pin store report.
# Zero npm dependencies; runs on plain Node.
FROM node:25-alpine@sha256:bdf2cca6fe3dabd014ea60163eca3f0f7015fbd5c7ee1b0e9ccb4ced6eb02ef4

WORKDIR /app
COPY product/package.json ./package.json
COPY product/src ./src

# no install step: the whole point of rugsnare is zero dependencies
ENTRYPOINT ["node", "src/mcp-server.js"]
