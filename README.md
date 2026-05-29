# Workbench Drag Path

Drag Obsidian file explorer items as shell-safe paths.

The goal is simple: when a file or folder is dragged from Obsidian's file explorer into a terminal, the drop payload should be a path that shells can use directly.

## Development

```bash
npm install
npm run build
```

Build output is `main.js`, copied into an Obsidian vault plugin folder for testing.

