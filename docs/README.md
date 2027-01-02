<div align="center">
  <h1>AnnotateANU Documentation</h1>
  <p>Code-sourced docs organized by topic. Start here, then follow the category that matches your goal.</p>
  <p>
    <a href="../README.md"><img alt="Project README" src="https://img.shields.io/badge/project-README-0ea5e9"></a>
    <a href="development/getting-started.md"><img alt="Getting Started" src="https://img.shields.io/badge/start-getting--started-10b981"></a>
    <a href="development/api-specs.md"><img alt="API Summary" src="https://img.shields.io/badge/api-summary-1f2937"></a>
    <a href="architecture/system-overview.mmd"><img alt="System Diagram" src="https://img.shields.io/badge/diagram-system--overview-6366f1"></a>
  </p>
</div>

<hr />

## Docs Map

```mermaid
flowchart TB
  nav["Docs Navigation"]
  nav --> features["Features"]
  nav --> architecture["Architecture"]
  nav --> development["Development"]
  nav --> userguide["User Guide"]

  features --> f1["features/data-management.md"]
  features --> f2["features/explore-gallery.md"]
  features --> f3["features/export-workflow.md"]
  features --> f4["features/quality-metrics-workflow.md"]
  features --> f5["features/project-overview.md"]

  architecture --> a1["architecture/README.md"]
  architecture --> a2["architecture/annotation-sync.md"]
  architecture --> a3["architecture/canvas.md"]

  development --> d1["development/getting-started.md"]
  development --> d2["development/api-specs.md"]
  development --> d3["development/byom-integration.md"]
  development --> d4["development/color-theme-guide.md"]
  development --> d6["development/mcp-server.md"]
  development --> d7["development/cvat-import.md"]
  development --> d5["development/docs-navigation.mmd"]

  userguide --> u1["user-guide/annotation-workspace.md"]
```

Diagram source: `docs/development/docs-navigation.mmd`.

## Categories

<table>
  <tr>
    <td>
      <h3>Features</h3>
      <p>How core features behave and how to use them.</p>
      <ul>
        <li><a href="features/data-management.md">Data management and tasks</a></li>
        <li><a href="features/project-overview.md">Overview of a project</a></li>
        <li><a href="features/explore-gallery.md">Explore gallery and filters</a></li>
        <li><a href="features/export-workflow.md">Export workflow</a></li>
        <li><a href="features/quality-metrics-workflow.md">Quality metrics workflow</a></li>
      </ul>
    </td>
    <td>
      <h3>User Guide</h3>
      <p>Day-to-day workflows inside the UI.</p>
      <ul>
        <li><a href="user-guide/annotation-workspace.md">Annotation workspace</a></li>
      </ul>
    </td>
  </tr>
  <tr>
    <td>
      <h3>Architecture</h3>
      <p>System structure, data flow, and performance notes.</p>
      <ul>
        <li><a href="architecture/README.md">Architecture overview</a></li>
        <li><a href="architecture/annotation-sync.md">Annotation sync (job mode)</a></li>
        <li><a href="architecture/canvas.md">Canvas architecture</a></li>
        <li><a href="architecture/database-schema.dbml">Database schema</a></li>
      </ul>
    </td>
    <td>
      <h3>Development</h3>
      <p>Setup, configuration, and integration references.</p>
      <ul>
        <li><a href="development/getting-started.md">Getting started</a></li>
        <li><a href="development/api-specs.md">API summary</a></li>
        <li><a href="development/byom-integration.md">BYOM integration</a></li>
        <li><a href="development/cvat-import.md">Import from CVAT</a></li>
        <li><a href="development/mcp-server.md">MCP server for AI agents</a></li>
        <li><a href="development/color-theme-guide.md">Color theme guide</a></li>
      </ul>
    </td>
  </tr>
</table>
