// The file-map panel's script: starts the app inside the webview. Bundled to dist/webview.js (with elkjs).
import { createPanelApp, type VsCodeApi } from "./app";

declare function acquireVsCodeApi(): VsCodeApi;

createPanelApp(document, acquireVsCodeApi());
