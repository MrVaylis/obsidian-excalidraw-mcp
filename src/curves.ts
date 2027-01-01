export type Point = [number, number];

export const MAX_SEGMENTS = 8192;
const MAX_DEPTH = 10;
const FLATNESS_TOLERANCE = 0.25;

function mid(a: Point, b: Point): Point {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

function distance(p: Point, a: Point, b: Point) {
  const x = b[0] - a[0],
    y = b[1] - a[1];
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1)),
  );
  return Math.hypot(p[0] - a[0] - x * t, p[1] - a[1] - y * t);
}

function flatten(
  a: Point,
  b: Point,
  c: Point,
  d: Point,
  result: Point[],
  depth = 0,
) {
  if (
    depth >= MAX_DEPTH ||
    Math.max(distance(b, a, d), distance(c, a, d)) <= FLATNESS_TOLERANCE
  ) {
    if (result.length > MAX_SEGMENTS)
      throw new Error("INSPECTION_SEGMENT_LIMIT");
    result.push(d);
    return;
  }
  const ab = mid(a, b),
    bc = mid(b, c),
    cd = mid(c, d);
  const left = mid(ab, bc),
    right = mid(bc, cd),
    center = mid(left, right);
  flatten(a, ab, left, center, result, depth + 1);
  flatten(center, right, cd, d, result, depth + 1);
}

// Центральная линия сглаженного пути RoughJS без случайного смещения штриха.
export function smoothPath(points: Point[]): Point[] {
  if (points.length < 3) return points;
  const result = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    const prev = points[i - 2] ?? a,
      next = points[i + 1] ?? b;
    const c1: Point = [
      a[0] + (b[0] - prev[0]) / 6,
      a[1] + (b[1] - prev[1]) / 6,
    ];
    const c2: Point = [
      b[0] - (next[0] - a[0]) / 6,
      b[1] - (next[1] - a[1]) / 6,
    ];
    flatten(a, c1, c2, b, result);
  }
  return result;
}
