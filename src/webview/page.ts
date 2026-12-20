// The panel page's elements: used by panel.ts to build the real page, and by the unit tests to build the same
// page in a simulated browser. No VS Code API here, so both can import it.

export const PANEL_BODY = `<header>
  <span id="title"></span>
  <span id="status" class="status">Reading the file…</span>
  <input id="search" type="search" placeholder="Find (/)" aria-label="Find a function or class by name" spellcheck="false">
  <span class="tools">
    <button id="imports" aria-pressed="false" title="Draw the packages this file imports, and which functions use them">Show imports</button>
    <button id="zoom-out" title="Zoom out (-)" aria-label="Zoom out">−</button>
    <button id="zoom-in" title="Zoom in (+)" aria-label="Zoom in">+</button>
    <button id="fit" title="Fit to the panel (0)">Fit</button>
  </span>
</header>
<svg id="map" role="img" aria-label="File map: functions and classes as boxes, calls as arrows. Click a box to open it."></svg>
<div id="card" class="card" role="tooltip" hidden></div>`;
