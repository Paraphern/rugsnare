# RugSnare MCP server - image for the Docker MCP Catalog.
# Read-only agent tool: public drift-feed status + local pin store report.
# Zero npm dependencies; runs on plain Node.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

WORKDIR /app
COPY product/package.json ./package.json
COPY product/src ./src

# no install step: the whole point of rugsnare is zero dependencies
ENTRYPOINT ["node", "src/mcp-server.js"]
