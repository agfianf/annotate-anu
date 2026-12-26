# AnnotateANU MCP server

Lets AI agents work in AnnotateANU over the Model Context Protocol: find images, look at them, suggest labels, review and export.

```bash
uv sync
uv run annotateanu-mcp login   # once a week, or set ANNOTATEANU_ACCESS_TOKEN
uv run annotateanu-mcp         # stdio, started by your client
uv run annotateanu-mcp http    # Streamable HTTP on 127.0.0.1:18714/mcp
```

Setup, settings and the list of tools: [docs/development/mcp-server.md](../../docs/development/mcp-server.md).
