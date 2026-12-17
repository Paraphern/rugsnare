# RugSnare MCP server - image for the Docker MCP Catalog.
# Read-only agent tool: public drift-feed status + local pin store report.
# Zero npm dependencies; runs on plain Node.
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400

WORKDIR /app
COPY product/package.json ./package.json
COPY product/src ./src

# no install step: the whole point of rugsnare is zero dependencies
ENTRYPOINT ["node", "src/mcp-server.js"]
