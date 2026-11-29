import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anchorBox, aspectRatioOf, containBox, nearestAspect, smartCanvas } from './aspect.js';

test('aspect ratios and Auto detection', () => {
  assert.equal(aspectRatioOf('4:3', 1920, 1080), 4 / 3);
  assert.equal(aspectRatioOf('auto', 1920, 1200), 1.6);
  assert.equal(nearestAspect(1920, 1200), '16:10');
  assert.equal(nearestAspect(1024, 768), '4:3');
  assert.equal(nearestAspect(3840, 2160), '16:9');
});

test('contain box centers the shape', () => {
  assert.deepEqual(containBox(1920, 1080, 4 / 3), { left: 240, top: 0, width: 1440, height: 1080 });
  assert.deepEqual(containBox(1024, 768, 16 / 9), { left: 0, top: 96, width: 1024, height: 576 });
});

test('smart canvas grows in one direction at one scale', () => {
  assert.deepEqual(smartCanvas(1024, 768), { scale: 1024 / 1920, width: 1920, height: 1440 });
  assert.deepEqual(smartCanvas(1920, 1200), { scale: 1, width: 1920, height: 1200 });
  const wide = smartCanvas(3440, 1440);
  assert.equal(wide.height, 1080);
  assert.ok(Math.abs(wide.width - 2580) < 1e-9);
});

test('boxes keep their anchor and are never clipped', () => {
  // Centered lyrics stay centered on a 4:3 canvas (1920×1440).
  const lyrics = { x: 160, y: 290, width: 1600, height: 500 };
  const placed = anchorBox(lyrics, 1920, 1440);
  assert.equal(placed.x, 160);
  assert.equal(placed.y + lyrics.height / 2, 720);
  // A top-left label stays near the top-left; a bottom-right one near the bottom-right.
  assert.ok(anchorBox({ x: 40, y: 30, width: 300, height: 60 }, 1920, 1440).y < 45);
  const bottomRight = anchorBox({ x: 1580, y: 990, width: 300, height: 60 }, 1920, 1440);
  assert.ok(1440 - (bottomRight.y + 60) < 45);
  // Full-slide boxes and boxes hanging off an edge stay inside or pinned.
  assert.deepEqual(anchorBox({ x: 0, y: 0, width: 1920, height: 1080 }, 1920, 1440), { x: 0, y: 180 });
  assert.equal(anchorBox({ x: -20, y: 0, width: 300, height: 100 }, 2400, 1080).x, -20);
  // Nothing designed inside the slide ends up outside the canvas.
  for (const y of [0, 100, 500, 980]) {
    const out = anchorBox({ x: 0, y, width: 100, height: 100 }, 1920, 1440);
    assert.ok(out.y >= 0 && out.y + 100 <= 1440);
  }
});
