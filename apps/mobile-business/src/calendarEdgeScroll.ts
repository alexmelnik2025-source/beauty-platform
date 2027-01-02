type Viewport = {
  x: number;
  y: number;
  width: number;
  height: number;
  maxX: number;
  maxY: number;
  headerHeight: number;
  scrollX: (x: number) => void;
  scrollY: (y: number) => void;
};

function speed(at: number, size: number) {
  const edge = Math.min(42, size / 4);
  const distance = Math.min(at, size - at);
  if (distance >= edge || edge <= 0) return 0;
  return (at < size / 2 ? -1 : 1) * Math.ceil(12 * (1 - Math.max(0, distance) / edge));
}

/** The gesture reports displacement from the original card, even when it scrolls out
 * of sight. Apply the same accumulated scroll to the preview and the final drop. */
export function calendarEdgeScroll() {
  let timer: ReturnType<typeof setInterval> | undefined;
  let origin: Viewport | undefined;
  let dx = 0;
  let dy = 0;
  let tick: () => void;

  function stop() {
    clearInterval(timer);
    timer = undefined;
    origin = undefined;
    dx = dy = 0;
  }
  function track(
    view: Viewport,
    x: number,
    y: number,
    released: boolean,
    draw: (dx: number, dy: number) => void,
  ) {
    if (released) {
      draw(dx, dy);
      stop();
      return;
    }
    const start = (origin ??= view);
    const vx = speed(x - start.x, start.width);
    const vy = speed(y - start.y - start.headerHeight, start.height - start.headerHeight);
    tick = () => {
      const nextX = Math.max(0, Math.min(start.maxX, start.x + dx + vx)) - start.x;
      const nextY = Math.max(0, Math.min(start.maxY, start.y + dy + vy)) - start.y;
      if (nextX === dx && nextY === dy) {
        clearInterval(timer);
        timer = undefined;
        return;
      }
      if (dx !== nextX) start.scrollX(start.x + nextX);
      if (dy !== nextY) start.scrollY(start.y + nextY);
      dx = nextX;
      dy = nextY;
      draw(dx, dy);
    };
    if (!timer && (vx || vy)) timer = setInterval(() => tick(), 32);
    draw(dx, dy);
  }
  return { track, stop };
}
