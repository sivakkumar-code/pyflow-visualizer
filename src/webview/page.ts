// The panel page's elements: used by panel.ts to build the real page, and by the unit tests to build the same
// page in a simulated browser. No VS Code API here, so both can import it.

export const PANEL_BODY = `<header>
  <span class="views" role="group" aria-label="Picture">
    <button id="view-map" aria-pressed="true" title="Every function and class in the file, and which calls which">File map</button>
    <button id="view-flow" aria-pressed="false" title="One function, step by step">Flowchart</button>
  </span>
  <select id="function" aria-label="Function to show as a flowchart" title="Function to show (follows the cursor)" hidden></select>
  <span id="title"></span>
  <span id="status" class="status">Reading the file…</span>
  <input id="search" type="search" placeholder="Find (/)" aria-label="Find a box by its text" spellcheck="false">
  <span class="tools">
    <button id="imports" aria-pressed="false" title="Draw the packages this file imports, and which functions use them">Show imports</button>
    <button id="zoom-out" title="Zoom out (-)" aria-label="Zoom out">−</button>
    <button id="zoom-in" title="Zoom in (+)" aria-label="Zoom in">+</button>
    <button id="fit" title="Fit to the panel (0)">Fit</button>
  </span>
</header>
<svg id="map" role="img" aria-label="File map: functions and classes as boxes, calls as arrows. Click a box to open it."></svg>
<div id="card" class="card" role="tooltip" hidden></div>`;

export const MAP_LABEL =
  "File map: functions and classes as boxes, calls as arrows. Click a box to open it; double-click a function for its flowchart.";
export const FLOW_LABEL = "Flowchart of one function: its steps as boxes, top to bottom. Click a box to open its line.";
