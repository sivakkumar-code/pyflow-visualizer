# PyFlow Visualizer

[![CI](https://github.com/sivakkumar-code/pyflow-visualizer/actions/workflows/ci.yml/badge.svg)](https://github.com/sivakkumar-code/pyflow-visualizer/actions/workflows/ci.yml)
![VS Code](https://img.shields.io/badge/VS%20Code-1.140%2B-blue)
![Python](https://img.shields.io/badge/python-3.10%2B-blue)
![TypeScript: strict](https://img.shields.io/badge/TypeScript-strict-informational)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

See a Python file as pictures you can click: a map of what's in the file, a flowchart of the function under your
cursor, and the calls between files. A VS Code extension for reading unfamiliar Python faster.

> **Status: early development.** This README describes only what works today. Features are added step by step.

## What it will show

| View               | Shows                                                                              |
| ------------------ | ---------------------------------------------------------------------------------- |
| File map           | the file's imports, classes, functions, and which of them call each other          |
| Function flowchart | the function under your cursor: if/else, loops, try/except, every return and raise |
| Call graph         | calls across the project's files, with guesses clearly marked as guesses           |

Click any box to jump to its line. The pictures redraw when you save, and follow the file you're in.

It reads your code; it never runs it.

## What works today

- **PyFlow: Show** (command palette, or the button in the editor's title bar, while a Python file is open) reads
  the file with your Python and draws its **file map** in a panel beside your code:
  - every class and function is a box, with what it is and its lines (`async method · lines 83–109`); methods sit
    inside their class, and functions defined inside a function sit inside it;
  - an arrow for each call between them, with `×2` when it's called more than once and `await` when it's awaited;
  - calls PyFlow can't follow without running the code are counted on the box (`4 unresolved calls`), not guessed;
  - **Show imports** adds the packages the file uses (dashed orange boxes) and which functions call them;
  - zoom with pinch or ⌘/Ctrl + scroll (or `+`, `−`, and `0` to fit), and move the map by dragging or scrolling;
  - colours follow your VS Code theme. The same panel is reused for the next file.

  And it's interactive:

  | Do this                         | And                                                                                                            |
  | ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
  | click a box                     | the editor opens that function or class at its `def` line                                                      |
  | click an arrow                  | the editor opens the call; click again for the next call when it's `×2` or more                                |
  | point at a box or arrow         | a card shows its signature, decorators and docstring; its callers and callees stay bright while the rest fades |
  | move the cursor in the file     | the function you're in is outlined in the map                                                                  |
  | switch to another `.py` tab     | the map switches with you (while the panel is open)                                                            |
  | save the file                   | the map redraws, keeping your zoom; a syntax error keeps the last picture and says where                       |
  | type in **Find** (or press `/`) | matching names are outlined; Enter centres the next one, Escape clears                                         |

  Problems are explained in one sentence (file isn't valid Python, no Python found, Python too old, file too big,
  took too long); technical details go to the **PyFlow** output panel.

- The file map from the analyzer's command line:

  ```bash
  PYTHONPATH=python python3 -m pyflow_analyzer filemap path/to/file.py
  ```

  It prints one JSON document ([schema](schema/filemap-1.schema.json)): the file's imports, its classes, functions
  and methods (with decorators, parameters, docstrings and line ranges), and every call, each marked as one of:

  | Kind         | Means                                                | Example                                                   |
  | ------------ | ---------------------------------------------------- | --------------------------------------------------------- |
  | `local`      | a function, method or class defined in this file     | `_log_call(...)`, `self.helper()`                         |
  | `import`     | something imported, with its full name               | `uuid.uuid4()` → `uuid.uuid4`, `Client()` → `mcp.Client`  |
  | `builtin`    | a Python builtin                                     | `len(...)`                                                |
  | `unresolved` | can't be known without running the code: not guessed | `client.call_tool(...)`, a parameter called as a function |

  A file that isn't valid Python gives a JSON error with the line and column ([schema](schema/error-1.schema.json)).
  The output is the same on every supported Python (tested on 3.10, 3.12 and 3.14).

- The **flowcharts** of every function in a file, from the analyzer's command line (the panel will draw them next):

  ```bash
  PYTHONPATH=python python3 -m pyflow_analyzer flowchart path/to/file.py
  ```

  One JSON document ([schema](schema/flowchart-1.schema.json)), each function as boxes and labelled arrows:

  | Code                                        | Becomes                                                                                   |
  | ------------------------------------------- | ----------------------------------------------------------------------------------------- |
  | statements that just run, one after another | one box with those lines (up to four, then `… N more`)                                    |
  | `if` / `elif` / `else`                      | a decision with `yes` / `no` arrows                                                       |
  | `for` / `while` (and their `else`)          | a loop: `each` or `yes` into the body, `back` to the loop, `done` or `no` out             |
  | `break` / `continue`                        | a small box going after the loop / back to it                                             |
  | `try` / `except` / `else` / `finally`       | `raises` arrows to each handler, `no exception` into `else`, everything through `finally` |
  | `with` / `async with`, `match` / `case`     | a `with` box; a decision with one arrow per `case`                                        |
  | `return` / `raise`                          | a box ending the path                                                                     |

  Labels are your code exactly as written. Boxes that contain `await` are marked, and code that can never run
  (after a `return`, say) is marked unreachable.

## Which Python it uses

1. the `pyflow.pythonPath` setting, if you set one;
2. otherwise the interpreter selected in the [Python extension](https://marketplace.visualstudio.com/items?itemName=ms-python.python);
3. otherwise `python3` (`python` on Windows) from your `PATH`.

It must be Python 3.10 or newer. Nothing is installed into it: the analyzer uses the standard library only.

| Setting                 | Default | Means                                                   |
| ----------------------- | ------- | ------------------------------------------------------- |
| `pyflow.pythonPath`     | (empty) | the interpreter to use; ignored in untrusted workspaces |
| `pyflow.timeoutSeconds` | `10`    | how long one file may take before PyFlow gives up       |
| `pyflow.maxFileSizeKB`  | `1024`  | larger files are not analyzed                           |

## Safety

PyFlow reads your code; it never imports or runs it. Running the analyzer still means starting a Python
interpreter, so:

- it works only in **trusted workspaces**, and a workspace can't choose the interpreter for you;
- the analyzer runs from its own folder with `python -B -E -s -S`, so files in your project (a `json.py`, say) can't
  replace the modules it imports, and `PYTHON*` variables, user site-packages and `.pth` files are ignored;
- it's started without a shell, so a file name can never be read as a command.

## How it's built

```
VS Code ── extension (TypeScript, src/) ── runs ──► analyzer (Python, python/pyflow_analyzer/) ── JSON ──► pictures
```

- **Extension:** TypeScript, bundled with esbuild into one file.
- **Analyzer:** Python standard library only (`ast`), Python 3.10+, so it runs on your own interpreter with nothing to
  install.

## Development

Requires Node.js 24 (`nvm use` reads `.nvmrc`), Python 3.10+, and VS Code 1.140+.

```bash
nvm use
npm ci                               # exact versions from package-lock.json
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"    # the analyzer's dev tools
.venv/bin/pre-commit install         # once: run the checks below on every commit
```

Run it: open this folder in VS Code and press **F5**. A second VS Code window opens with the extension loaded. Open
any `.py` file there and run **PyFlow: Show** (Cmd+Shift+P / Ctrl+Shift+P).

| Command                  | Does                                                                |
| ------------------------ | ------------------------------------------------------------------- |
| `npm run build`          | bundle `src/` into `dist/extension.js` (`npm run watch` to rebuild) |
| `npm run check`          | type check, ESLint, Prettier check, unit tests with coverage        |
| `npm run test:extension` | start a real VS Code with the extension and run the extension tests |
| `.venv/bin/ruff check .` | lint the analyzer (`ruff format .` to format)                       |
| `.venv/bin/mypy`         | strict type check of the analyzer                                   |
| `.venv/bin/pytest --cov` | analyzer tests + coverage (must stay ≥ 90%)                         |

CI runs all of these on every push: the extension inside VS Code 1.140.0 (the oldest supported) and the latest
release, every analyzer check on Python 3.14, the analyzer's tests on Python 3.10 (the oldest supported), plus
`npm audit` and `pip-audit`.

## How this repo is built: one step per branch

Each step lives on its own branch (`step-00-…`, `step-01-…`) and builds on the one before, so you can see what was
added and why. `main` is the latest finished step.

| Step  | What it added                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------- |
| ✅ 00 | Extension skeleton: one command, strict TypeScript, esbuild, F5 launch                                        |
| ✅ 01 | Quality gates for both languages, tests inside a real VS Code, analyzer skeleton, GitHub Actions CI           |
| ✅ 02 | Analyzer file map: imports, symbols and resolved calls as schema-checked JSON; golden-file tests              |
| ✅ 03 | The bridge: your interpreter, safe process launch, time and size limits, clear messages                       |
| ✅ 04 | The file map panel: boxes and arrows laid out by elkjs, theme colours, zoom and pan, "Show imports"           |
| ✅ 05 | Interactive map: click to open code, hover cards and highlights, follow cursor and file, live refresh, search |
| ✅ 06 | Analyzer flowcharts: every function's control flow as boxes and labelled arrows, schema-checked               |

## License

[MIT](LICENSE). The file map's layout uses [elkjs](https://github.com/kieler/elkjs) (EPL-2.0), bundled into the
panel's script; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
