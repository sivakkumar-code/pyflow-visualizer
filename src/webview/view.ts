// Zoom and pan, as numbers only: the visible rectangle of the drawing (the SVG viewBox). Pure, so it's unit-tested.

export interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;

/** Show the whole drawing, centred, never larger than 100% (small files shouldn't be blown up). */
export function fit(content: { width: number; height: number }, viewport: { width: number; height: number }): ViewBox {
  const scale = Math.min(1, viewport.width / Math.max(content.width, 1), viewport.height / Math.max(content.height, 1));
  const width = viewport.width / scale;
  const height = viewport.height / scale;
  return { x: (content.width - width) / 2, y: (content.height - height) / 2, width, height };
}

/** Current zoom: drawing pixels per screen pixel. */
export function scaleOf(view: ViewBox, viewport: { width: number }): number {
  return viewport.width / view.width;
}

/**
 * Zoom by `factor` (> 1 = closer) keeping the drawing point under the cursor where it is.
 * `at` is the cursor position as a fraction of the viewport (0..1 on each axis).
 */
export function zoom(
  view: ViewBox,
  factor: number,
  at: { fx: number; fy: number },
  viewport: { width: number },
): ViewBox {
  const current = scaleOf(view, viewport);
  const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, current * factor));
  const ratio = current / next;
  const width = view.width * ratio;
  const height = view.height * ratio;
  const focusX = view.x + at.fx * view.width;
  const focusY = view.y + at.fy * view.height;
  return { x: focusX - at.fx * width, y: focusY - at.fy * height, width, height };
}

/** Move the drawing by (dx, dy) SCREEN pixels, as when dragging it. */
export function pan(view: ViewBox, dx: number, dy: number, viewport: { width: number }): ViewBox {
  const scale = scaleOf(view, viewport);
  return { ...view, x: view.x - dx / scale, y: view.y - dy / scale };
}

/** The same zoom, moved so that `point` (in drawing coordinates) is in the centre of the panel. */
export function centerOn(view: ViewBox, point: { x: number; y: number }): ViewBox {
  return { ...view, x: point.x - view.width / 2, y: point.y - view.height / 2 };
}
