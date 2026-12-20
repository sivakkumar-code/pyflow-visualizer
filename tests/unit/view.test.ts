import { describe, expect, it } from "vitest";

import { fit, MAX_SCALE, MIN_SCALE, pan, scaleOf, zoom } from "../../src/webview/view";

const viewport = { width: 800, height: 600 };

describe("fit", () => {
  it("never enlarges a small drawing, and centres it", () => {
    const view = fit({ width: 400, height: 300 }, viewport);
    expect(scaleOf(view, viewport)).toBe(1);
    expect(view).toEqual({ x: -200, y: -150, width: 800, height: 600 });
  });

  it("shrinks a large drawing to fit, keeping its proportions", () => {
    const view = fit({ width: 1600, height: 600 }, viewport);
    expect(scaleOf(view, viewport)).toBe(0.5);
    expect(view.width).toBe(1600);
    expect(view.height).toBe(1200);
  });

  it("copes with an empty drawing", () => {
    expect(scaleOf(fit({ width: 0, height: 0 }, viewport), viewport)).toBe(1);
  });
});

describe("zoom", () => {
  const start = fit({ width: 800, height: 600 }, viewport); // scale 1, x 0, y 0

  it("keeps the point under the cursor in place", () => {
    const at = { fx: 0.25, fy: 0.5 };
    const before = { x: start.x + at.fx * start.width, y: start.y + at.fy * start.height };
    const view = zoom(start, 2, at, viewport);
    expect(scaleOf(view, viewport)).toBe(2);
    expect(view.x + at.fx * view.width).toBeCloseTo(before.x);
    expect(view.y + at.fy * view.height).toBeCloseTo(before.y);
  });

  it("stops at the closest and farthest zoom", () => {
    expect(scaleOf(zoom(start, 100, { fx: 0.5, fy: 0.5 }, viewport), viewport)).toBe(MAX_SCALE);
    expect(scaleOf(zoom(start, 0.001, { fx: 0.5, fy: 0.5 }, viewport), viewport)).toBe(MIN_SCALE);
  });
});

describe("pan", () => {
  it("moves the drawing with the pointer, in screen pixels", () => {
    const zoomedIn = zoom(fit({ width: 800, height: 600 }, viewport), 2, { fx: 0, fy: 0 }, viewport);
    const moved = pan(zoomedIn, 100, -40, viewport);
    expect(moved.x - zoomedIn.x).toBeCloseTo(-50); // 100 screen px = 50 drawing px at 2x
    expect(moved.y - zoomedIn.y).toBeCloseTo(20);
    expect(moved.width).toBe(zoomedIn.width);
  });
});
