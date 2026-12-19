# PyFlow Visualizer

See a Python file as pictures you can click: a map of what's in the file, a flowchart of the function under your
cursor, and the calls between files. A VS Code extension for reading unfamiliar Python faster.

> **Status: early development.** This README describes only what works today. Features are added step by step.

## What it will show

| View | Shows |
|---|---|
| File map | the file's imports, classes, functions, and which of them call each other |
| Function flowchart | the function under your cursor: if/else, loops, try/except, every return and raise |
| Call graph | calls across the project's files, with guesses clearly marked as guesses |

Click any box to jump to its line. The pictures redraw when you save, and follow the file you're in.

It reads your code; it never runs it.

## What works today

- The extension loads in VS Code and adds one command, **PyFlow: Show**, available while a Python file is open
  (command palette, or the button in the editor's title bar). For now it reports the file's name and line count.

## Try it (development)

Requires Node.js 22+ and VS Code 1.140+.

```bash
npm install
npm run build
```

Then open this folder in VS Code and press **F5**. A second VS Code window opens with the extension loaded. Open
any `.py` file there and run **PyFlow: Show** from the command palette (Cmd+Shift+P / Ctrl+Shift+P).

| Command | Does |
|---|---|
| `npm run build` | bundle `src/` into `dist/extension.js` |
| `npm run watch` | rebuild on every save |
| `npm run typecheck` | strict TypeScript check, no output files |

## License

[MIT](LICENSE)
