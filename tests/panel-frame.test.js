import assert from "node:assert/strict";
import test from "node:test";
import { FRAME_GAP, FRAME_MIN, fitFrame, moveFrame, readFrame, resizeFrame } from "../lib/panel-frame.js";

const view = { width: 1280, height: 800 };
const start = { x: 850, y: 140, width: 410, height: 640 };

test("the AI chat moves by its header but stays whole in the window", () => {
  assert.deepEqual(moveFrame(start, -300, -40, view), { x: 550, y: 100, width: 410, height: 640 });
  assert.deepEqual(moveFrame(start, 400, 300, view), { x: 1280 - FRAME_GAP - 410, y: 800 - FRAME_GAP - 640, width: 410, height: 640 }, "not past the right or bottom");
  assert.deepEqual(moveFrame(start, -2000, -2000, view), { x: FRAME_GAP, y: FRAME_GAP, width: 410, height: 640 }, "not past the left or top");
});

test("pulling an edge sizes the chat from that side only", () => {
  assert.deepEqual(resizeFrame(start, "w", -200, 0, view), { x: 650, y: 140, width: 610, height: 640 }, "the right edge stays");
  assert.deepEqual(resizeFrame(start, "n", 0, -100, view), { x: 850, y: 40, width: 410, height: 740 }, "the bottom edge stays");
  assert.deepEqual(resizeFrame(start, "nw", 300, 400, view), { x: 1260 - FRAME_MIN.width, y: 780 - FRAME_MIN.height, ...FRAME_MIN }, "no smaller than the least size");
  assert.deepEqual(resizeFrame({ x: 100, y: 100, width: 400, height: 400 }, "se", 2000, 2000, view), { x: 100, y: 100, width: 1280 - FRAME_GAP - 100, height: 800 - FRAME_GAP - 100 }, "not past the window");
  assert.deepEqual(resizeFrame(start, "n", 0, -500, view), { x: 850, y: FRAME_GAP, width: 410, height: 780 - FRAME_GAP }, "the top stops at the window's edge");
});

test("a kept place fits a smaller window, and a broken one is ignored", () => {
  assert.deepEqual(fitFrame({ x: 900, y: 500, width: 600, height: 700 }, { width: 1024, height: 700 }), { x: 1024 - FRAME_GAP - 600, y: FRAME_GAP, width: 600, height: 700 - 2 * FRAME_GAP });
  assert.deepEqual(fitFrame({ x: 0, y: 0, width: 100, height: 100 }, view), { x: FRAME_GAP, y: FRAME_GAP, ...FRAME_MIN });
  assert.deepEqual(readFrame({ x: 1, y: 2, width: 400, height: 500 }), { x: 1, y: 2, width: 400, height: 500 });
  for (const broken of [null, "x", { x: 1, y: 2, width: "400", height: 500 }, { x: NaN, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: 0, height: 10 }]) {
    assert.equal(readFrame(broken), null);
  }
});
