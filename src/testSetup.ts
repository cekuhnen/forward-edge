// The tests run in Node, which has no Path2D. The menu art builds some of its shapes when it
// loads (src/ui/art), so a test that imports the screens needs one; none of them draws, so a
// stand-in that takes the calls and keeps nothing is enough.
if (typeof globalThis.Path2D === 'undefined') {
  class Path2DStub {
    addPath() {}
    moveTo() {}
    lineTo() {}
    closePath() {}
    bezierCurveTo() {}
    quadraticCurveTo() {}
    arc() {}
    arcTo() {}
    ellipse() {}
    rect() {}
    roundRect() {}
  }
  (globalThis as { Path2D?: unknown }).Path2D = Path2DStub;
}
