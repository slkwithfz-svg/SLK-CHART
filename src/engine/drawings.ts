import { DrawingObject, DrawingPoint, DrawingToolType } from '../types/chart';
import { formatPrice } from './symbols';

export interface ViewportTransform {
  width: number;
  height: number;
  timeToX: (time: number) => number;
  xToTime: (x: number) => number;
  priceToY: (price: number) => number;
  yToPrice: (y: number) => number;
  symbol: string;
}

export const DRAWING_TOOL_META: {
  id: DrawingToolType;
  label: string;
  group: 'cursor' | 'lines' | 'fib' | 'shapes' | 'measure';
  requiredPoints: number;
  shortcut?: string;
}[] = [
  { id: 'cursor', label: 'Crosshair / Select', group: 'cursor', requiredPoints: 0, shortcut: 'Esc' },
  { id: 'trendline', label: 'Trend Line', group: 'lines', requiredPoints: 2, shortcut: 'Alt+T' },
  { id: 'ray', label: 'Ray', group: 'lines', requiredPoints: 2 },
  { id: 'horizontal', label: 'Horizontal Line', group: 'lines', requiredPoints: 1, shortcut: 'Alt+H' },
  { id: 'vertical', label: 'Vertical Line', group: 'lines', requiredPoints: 1, shortcut: 'Alt+V' },
  { id: 'channel', label: 'Parallel Channel', group: 'lines', requiredPoints: 3 },
  { id: 'fibRetracement', label: 'Fib Retracement', group: 'fib', requiredPoints: 2, shortcut: 'Alt+F' },
  { id: 'fibExtension', label: 'Fib Extension', group: 'fib', requiredPoints: 3 },
  { id: 'fibFan', label: 'Fib Speed Fan', group: 'fib', requiredPoints: 2 },
  { id: 'fibTimeZone', label: 'Fib Time Zones', group: 'fib', requiredPoints: 2 },
  { id: 'pitchfork', label: 'Andrews Pitchfork', group: 'fib', requiredPoints: 3 },
  { id: 'gannBox', label: 'Gann Box', group: 'fib', requiredPoints: 2 },
  { id: 'rectangle', label: 'Rectangle', group: 'shapes', requiredPoints: 2, shortcut: 'Alt+R' },
  { id: 'ellipse', label: 'Ellipse', group: 'shapes', requiredPoints: 2 },
  { id: 'triangle', label: 'Triangle', group: 'shapes', requiredPoints: 3 },
  { id: 'arrow', label: 'Arrow', group: 'shapes', requiredPoints: 2 },
  { id: 'brush', label: 'Freehand Brush', group: 'shapes', requiredPoints: 2 },
  { id: 'text', label: 'Text Note', group: 'shapes', requiredPoints: 1 },
  { id: 'priceRange', label: 'Price Range', group: 'measure', requiredPoints: 2 },
  { id: 'dateRange', label: 'Date Range', group: 'measure', requiredPoints: 2 },
  { id: 'longPosition', label: 'Long Position (R:R)', group: 'measure', requiredPoints: 2 },
  { id: 'shortPosition', label: 'Short Position (R:R)', group: 'measure', requiredPoints: 2 },
  { id: 'measure', label: 'Measure Ruler', group: 'measure', requiredPoints: 2, shortcut: 'Shift+Click' },
];

export function getRequiredPoints(tool: DrawingToolType): number {
  return DRAWING_TOOL_META.find((m) => m.id === tool)?.requiredPoints ?? 2;
}

const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const FIB_COLORS = ['#64748B', '#EF4444', '#F59E0B', '#10B981', '#06B6D4', '#3B82F6', '#8B5CF6'];

function setDash(ctx: CanvasRenderingContext2D, style: DrawingObject['lineStyle']) {
  if (style === 'dashed') ctx.setLineDash([6, 4]);
  else if (style === 'dotted') ctx.setLineDash([2, 3]);
  else ctx.setLineDash([]);
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): boolean {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-9) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function resolvePositionLevels(drawing: DrawingObject): {
  isLong: boolean;
  entry: number;
  target: number;
  stop: number;
} {
  const isLong = drawing.tool === 'longPosition';
  const entry = drawing.points[0].price;
  const rawSecond = (drawing.points[1] ?? drawing.points[0]).price;
  const fallbackDist = Math.abs(rawSecond - entry) || entry * 0.01;

  // Ensure Target sits on the profitable side of Entry (even if user dragged the wrong way)
  const target = isLong
    ? rawSecond > entry
      ? rawSecond
      : entry + fallbackDist
    : rawSecond < entry
      ? rawSecond
      : entry - fallbackDist;

  // Support explicit 3rd draggable handle (points[2]) for interactive Stop Loss adjustment
  const rawStop =
    drawing.points[2]?.price ??
    drawing.stopPrice ??
    (isLong ? entry - Math.abs(target - entry) * 0.5 : entry + Math.abs(target - entry) * 0.5);
  const stopDist = Math.abs(rawStop - entry) || fallbackDist * 0.5;
  const stop = isLong
    ? rawStop < entry
      ? rawStop
      : entry - stopDist
    : rawStop > entry
      ? rawStop
      : entry + stopDist;

  return { isLong, entry, target, stop };
}

export function hitTestDrawing(
  drawing: DrawingObject,
  mx: number,
  my: number,
  vp: ViewportTransform
): { hit: boolean; handleIndex: number | null } {
  if (!drawing.visible || drawing.points.length === 0) return { hit: false, handleIndex: null };

  const count = drawing.points.length;
  const pts: { x: number; y: number }[] = new Array(count);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < count; i++) {
    const x = vp.timeToX(drawing.points[i].time);
    const y = vp.priceToY(drawing.points[i].price);
    pts[i] = { x, y };
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  // Check anchor handles first (10px comfortable grab radius)
  for (let i = 0; i < count; i++) {
    if (Math.hypot(mx - pts[i].x, my - pts[i].y) <= 10) {
      return { hit: true, handleIndex: i };
    }
  }

  const tol = 10;
  const p0 = pts[0];
  const p1 = pts[1] ?? p0;
  const p2 = pts[2] ?? p1;

  switch (drawing.tool) {
    case 'horizontal':
      return { hit: Math.abs(my - p0.y) <= tol, handleIndex: null };
    case 'vertical':
      return { hit: Math.abs(mx - p0.x) <= tol, handleIndex: null };
    case 'text': {
      const approxW = Math.max(76, (drawing.text?.length ?? 10) * 7.8 + 18);
      return {
        hit: mx >= p0.x - 10 && mx <= p0.x + approxW && my >= p0.y - 22 && my <= p0.y + 14,
        handleIndex: null,
      };
    }
    case 'trendline':
    case 'arrow': {
      if (mx < minX - tol || mx > maxX + tol || my < minY - tol || my > maxY + tol) {
        return { hit: false, handleIndex: null };
      }
      return { hit: distToSegment(mx, my, p0.x, p0.y, p1.x, p1.y) <= tol, handleIndex: null };
    }
    case 'ray': {
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy) || 1;
      const mult = Math.max(vp.width, vp.height) * 2;
      const rx = p0.x + (dx / len) * mult;
      const ry = p0.y + (dy / len) * mult;
      return { hit: distToSegment(mx, my, p0.x, p0.y, rx, ry) <= tol, handleIndex: null };
    }
    case 'channel': {
      const offsetY = count >= 3 ? p2.y - p0.y : -40;
      const offsetX = count >= 3 ? p2.x - p0.x : 0;
      const d1 = distToSegment(mx, my, p0.x, p0.y, p1.x, p1.y);
      const d2 = distToSegment(mx, my, p0.x + offsetX, p0.y + offsetY, p1.x + offsetX, p1.y + offsetY);
      const dMid = distToSegment(
        mx,
        my,
        p0.x + offsetX * 0.5,
        p0.y + offsetY * 0.5,
        p1.x + offsetX * 0.5,
        p1.y + offsetY * 0.5
      );
      return { hit: Math.min(d1, d2, dMid) <= tol + 2, handleIndex: null };
    }
    case 'fibRetracement': {
      const leftX = Math.min(p0.x, p1.x);
      const rightX = Math.max(p0.x, p1.x);
      const spanX = Math.max(80, rightX - leftX);
      const topY = Math.min(p0.y, p1.y);
      const botY = Math.max(p0.y, p1.y);
      return {
        hit: mx >= leftX - tol && mx <= leftX + spanX + tol && my >= topY - tol && my <= botY + tol,
        handleIndex: null,
      };
    }
    case 'fibExtension': {
      const extLevels = [0, 0.618, 1, 1.272, 1.618, 2.618];
      const delta = (drawing.points[1]?.price ?? drawing.points[0].price) - drawing.points[0].price;
      const baseX = p2.x;
      const rightX = Math.max(baseX + 140, vp.width - 80);
      if (
        distToSegment(mx, my, p0.x, p0.y, p1.x, p1.y) <= tol ||
        distToSegment(mx, my, p1.x, p1.y, p2.x, p2.y) <= tol
      ) {
        return { hit: true, handleIndex: null };
      }
      if (mx >= baseX - tol && mx <= rightX + tol) {
        for (let i = 0; i < extLevels.length; i++) {
          const y = vp.priceToY((drawing.points[2]?.price ?? drawing.points[0].price) + delta * extLevels[i]);
          if (Math.abs(my - y) <= tol) return { hit: true, handleIndex: null };
        }
      }
      return { hit: false, handleIndex: null };
    }
    case 'fibFan': {
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const ratios = [0.236, 0.382, 0.5, 0.618, 0.786, 1];
      for (let i = 0; i < ratios.length; i++) {
        if (distToSegment(mx, my, p0.x, p0.y, p0.x + dx * 3, p0.y + dy * ratios[i] * 3) <= tol) {
          return { hit: true, handleIndex: null };
        }
      }
      return { hit: false, handleIndex: null };
    }
    case 'pitchfork': {
      const midX = (p1.x + p2.x) * 0.5;
      const midY = (p1.y + p2.y) * 0.5;
      const mdx = midX - p0.x;
      const mdy = midY - p0.y;
      const ext = 3;
      const dBase = distToSegment(mx, my, p1.x, p1.y, p2.x, p2.y);
      const dMed = distToSegment(mx, my, p0.x, p0.y, p0.x + mdx * ext, p0.y + mdy * ext);
      const dUp = distToSegment(mx, my, p1.x, p1.y, p1.x + mdx * ext, p1.y + mdy * ext);
      const dLo = distToSegment(mx, my, p2.x, p2.y, p2.x + mdx * ext, p2.y + mdy * ext);
      return { hit: Math.min(dBase, dMed, dUp, dLo) <= tol, handleIndex: null };
    }
    case 'ellipse': {
      const cx = (p0.x + p1.x) * 0.5;
      const cy = (p0.y + p1.y) * 0.5;
      const rx = Math.max(6, Math.abs(p1.x - p0.x) * 0.5) + tol;
      const ry = Math.max(6, Math.abs(p1.y - p0.y) * 0.5) + tol;
      const norm = ((mx - cx) * (mx - cx)) / (rx * rx) + ((my - cy) * (my - cy)) / (ry * ry);
      return { hit: norm <= 1, handleIndex: null };
    }
    case 'triangle': {
      if (mx < minX - tol || mx > maxX + tol || my < minY - tol || my > maxY + tol) {
        return { hit: false, handleIndex: null };
      }
      const inside = pointInTriangle(mx, my, p0.x, p0.y, p1.x, p1.y, p2.x, p2.y);
      const onEdge =
        distToSegment(mx, my, p0.x, p0.y, p1.x, p1.y) <= tol ||
        distToSegment(mx, my, p1.x, p1.y, p2.x, p2.y) <= tol ||
        distToSegment(mx, my, p2.x, p2.y, p0.x, p0.y) <= tol;
      return { hit: inside || onEdge, handleIndex: null };
    }
    case 'longPosition':
    case 'shortPosition': {
      const { entry, target, stop } = resolvePositionLevels(drawing);
      const leftX = Math.min(p0.x, p1.x) - tol;
      const rightX = leftX + Math.max(90, Math.abs(p1.x - p0.x)) + tol * 2;
      const yEntry = vp.priceToY(entry);
      const yTarget = vp.priceToY(target);
      const yStop = vp.priceToY(stop);
      const topY = Math.min(yEntry, yTarget, yStop) - tol;
      const botY = Math.max(yEntry, yTarget, yStop) + tol;
      return { hit: mx >= leftX && mx <= rightX && my >= topY && my <= botY, handleIndex: null };
    }
    case 'fibTimeZone': {
      const step = p1.x - p0.x;
      const fibs = [0, 1, 2, 3, 5, 8, 13, 21, 34];
      for (let i = 0; i < fibs.length; i++) {
        if (Math.abs(mx - (p0.x + step * fibs[i])) <= tol) {
          return { hit: true, handleIndex: null };
        }
      }
      return { hit: false, handleIndex: null };
    }
    case 'brush': {
      if (mx < minX - tol || mx > maxX + tol || my < minY - tol || my > maxY + tol) {
        return { hit: false, handleIndex: null };
      }
      if (count === 1) {
        return { hit: Math.hypot(mx - p0.x, my - p0.y) <= tol, handleIndex: null };
      }
      for (let i = 1; i < count; i++) {
        if (distToSegment(mx, my, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= tol) {
          return { hit: true, handleIndex: null };
        }
      }
      return { hit: false, handleIndex: null };
    }
    default: {
      return {
        hit: mx >= minX - tol && mx <= maxX + tol && my >= minY - tol && my <= maxY + tol,
        handleIndex: null,
      };
    }
  }
}

export function renderDrawing(
  ctx: CanvasRenderingContext2D,
  d: DrawingObject,
  vp: ViewportTransform,
  isSelected: boolean,
  isDraft = false
) {
  if (!d.visible || d.points.length === 0) return;

  const pts = d.points.map((p) => ({ x: vp.timeToX(p.time), y: vp.priceToY(p.price), raw: p }));
  const p0 = pts[0];
  const p1 = pts[1] ?? p0;
  const p2 = pts[2] ?? p1;

  ctx.save();
  ctx.strokeStyle = d.color;
  ctx.fillStyle = d.fillColor ?? `${d.color}22`;
  ctx.lineWidth = isSelected ? d.lineWidth + 0.75 : d.lineWidth;
  setDash(ctx, d.lineStyle);

  switch (d.tool) {
    case 'trendline': {
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      break;
    }

    case 'ray': {
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy) || 1;
      const mult = Math.max(vp.width, vp.height) * 2;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p0.x + (dx / len) * mult, p0.y + (dy / len) * mult);
      ctx.stroke();
      break;
    }

    case 'horizontal': {
      ctx.beginPath();
      ctx.moveTo(0, p0.y);
      ctx.lineTo(vp.width, p0.y);
      ctx.stroke();
      // Price tag on right edge
      const txt = formatPrice(p0.raw.price, vp.symbol);
      ctx.setLineDash([]);
      ctx.fillStyle = d.color;
      ctx.fillRect(vp.width - 74, p0.y - 9, 70, 18);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '500 10px "IBM Plex Mono", monospace';
      ctx.fillText(txt, vp.width - 69, p0.y + 3.5);
      break;
    }

    case 'vertical': {
      ctx.beginPath();
      ctx.moveTo(p0.x, 0);
      ctx.lineTo(p0.x, vp.height);
      ctx.stroke();
      break;
    }

    case 'channel': {
      const offsetY = pts.length >= 3 ? p2.y - p0.y : -40;
      const offsetX = pts.length >= 3 ? p2.x - p0.x : 0;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p1.x + offsetX, p1.y + offsetY);
      ctx.lineTo(p0.x + offsetX, p0.y + offsetY);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.moveTo(p0.x + offsetX, p0.y + offsetY);
      ctx.lineTo(p1.x + offsetX, p1.y + offsetY);
      ctx.stroke();

      // Midline dashed
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(p0.x + offsetX * 0.5, p0.y + offsetY * 0.5);
      ctx.lineTo(p1.x + offsetX * 0.5, p1.y + offsetY * 0.5);
      ctx.stroke();
      break;
    }

    case 'fibRetracement': {
      const leftX = Math.min(p0.x, p1.x);
      const rightX = Math.max(p0.x, p1.x);
      const spanX = Math.max(80, rightX - leftX);
      const priceDiff = p1.raw.price - p0.raw.price;

      ctx.font = '500 10px "IBM Plex Mono", monospace';
      FIB_LEVELS.forEach((lvl, idx) => {
        const price = p1.raw.price - priceDiff * lvl;
        const y = vp.priceToY(price);
        const col = FIB_COLORS[idx % FIB_COLORS.length];

        if (idx > 0) {
          const prevPrice = p1.raw.price - priceDiff * FIB_LEVELS[idx - 1];
          const prevY = vp.priceToY(prevPrice);
          ctx.fillStyle = `${col}16`;
          ctx.fillRect(leftX, Math.min(y, prevY), spanX, Math.abs(y - prevY));
        }

        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.moveTo(leftX, y);
        ctx.lineTo(leftX + spanX, y);
        ctx.stroke();

        ctx.fillStyle = col;
        ctx.fillText(`${(lvl * 100).toFixed(1)}% (${formatPrice(price, vp.symbol)})`, leftX + 6, y - 3);
      });

      ctx.strokeStyle = d.color;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      break;
    }

    case 'fibExtension': {
      const extLevels = [0, 0.618, 1, 1.272, 1.618, 2.618];
      const delta = p1.raw.price - p0.raw.price;
      const baseX = p2.x;
      const rightX = Math.max(baseX + 140, vp.width - 80);

      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.font = '500 10px "IBM Plex Mono", monospace';
      extLevels.forEach((lvl, idx) => {
        const price = p2.raw.price + delta * lvl;
        const y = vp.priceToY(price);
        const col = FIB_COLORS[idx % FIB_COLORS.length];
        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.moveTo(baseX, y);
        ctx.lineTo(rightX, y);
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.fillText(`${lvl.toFixed(3)} (${formatPrice(price, vp.symbol)})`, baseX + 6, y - 3);
      });
      break;
    }

    case 'fibFan': {
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const ratios = [0.236, 0.382, 0.5, 0.618, 0.786, 1];
      ratios.forEach((r, idx) => {
        ctx.strokeStyle = FIB_COLORS[idx % FIB_COLORS.length];
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p0.x + dx * 3, p0.y + dy * r * 3);
        ctx.stroke();
      });
      break;
    }

    case 'fibTimeZone': {
      const step = p1.x - p0.x;
      const fibs = [0, 1, 2, 3, 5, 8, 13, 21, 34];
      ctx.font = '500 10px "IBM Plex Mono", monospace';
      fibs.forEach((f, idx) => {
        const x = p0.x + step * f;
        if (x < 0 || x > vp.width) return;
        ctx.strokeStyle = FIB_COLORS[idx % FIB_COLORS.length];
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, vp.height);
        ctx.stroke();
        ctx.fillStyle = FIB_COLORS[idx % FIB_COLORS.length];
        ctx.fillText(`${f}`, x + 3, 16);
      });
      break;
    }

    case 'pitchfork': {
      const midX = (p1.x + p2.x) * 0.5;
      const midY = (p1.y + p2.y) * 0.5;
      const mdx = midX - p0.x;
      const mdy = midY - p0.y;
      const ext = 3;

      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

      // Median line
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p0.x + mdx * ext, p0.y + mdy * ext);
      ctx.stroke();

      // Upper & Lower tines
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x + mdx * ext, p1.y + mdy * ext);
      ctx.moveTo(p2.x, p2.y);
      ctx.lineTo(p2.x + mdx * ext, p2.y + mdy * ext);
      ctx.stroke();
      break;
    }

    case 'gannBox': {
      const x = Math.min(p0.x, p1.x);
      const y = Math.min(p0.y, p1.y);
      const w = Math.abs(p1.x - p0.x);
      const h = Math.abs(p1.y - p0.y);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);

      const ratios = [0.25, 0.5, 0.75];
      ctx.setLineDash([3, 3]);
      ratios.forEach((r) => {
        ctx.beginPath();
        ctx.moveTo(x + w * r, y);
        ctx.lineTo(x + w * r, y + h);
        ctx.moveTo(x, y + h * r);
        ctx.lineTo(x + w, y + h * r);
        ctx.stroke();
      });
      // Gann diagonals
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      ctx.lineTo(x + w, y);
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y + h);
      ctx.stroke();
      break;
    }

    case 'rectangle': {
      const x = Math.min(p0.x, p1.x);
      const y = Math.min(p0.y, p1.y);
      const w = Math.abs(p1.x - p0.x);
      const h = Math.abs(p1.y - p0.y);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      break;
    }

    case 'ellipse': {
      const cx = (p0.x + p1.x) * 0.5;
      const cy = (p0.y + p1.y) * 0.5;
      const rx = Math.max(2, Math.abs(p1.x - p0.x) * 0.5);
      const ry = Math.max(2, Math.abs(p1.y - p0.y) * 0.5);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'triangle': {
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'arrow': {
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      const headLen = 11;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x - headLen * Math.cos(angle - Math.PI / 6), p1.y - headLen * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(p1.x - headLen * Math.cos(angle + Math.PI / 6), p1.y - headLen * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fillStyle = d.color;
      ctx.fill();
      break;
    }

    case 'brush': {
      if (pts.length > 1) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i].x, pts[i].y);
        }
        ctx.stroke();
      }
      break;
    }

    case 'text': {
      const label = d.text || 'Chart Note';
      ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(p0.x - 6, p0.y - 16, tw + 12, 22);
      ctx.strokeStyle = d.color;
      ctx.strokeRect(p0.x - 6, p0.y - 16, tw + 12, 22);
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(label, p0.x, p0.y - 1);
      break;
    }

    case 'priceRange':
    case 'dateRange':
    case 'measure': {
      const x = Math.min(p0.x, p1.x);
      const y = Math.min(p0.y, p1.y);
      const w = Math.abs(p1.x - p0.x);
      const h = Math.abs(p1.y - p0.y);
      const delta = p1.raw.price - p0.raw.price;
      const pct = p0.raw.price !== 0 ? (delta / p0.raw.price) * 100 : 0;
      const isUp = delta >= 0;
      const color = d.tool === 'dateRange' ? '#3B82F6' : isUp ? '#0ECB81' : '#F6465D';
      ctx.fillStyle = `${color}22`;
      ctx.strokeStyle = color;
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);

      const mins = Math.round(Math.abs(p1.raw.time - p0.raw.time) / 60);
      const timeStr = mins >= 1440 ? `${(mins / 1440).toFixed(1)}d` : mins >= 60 ? `${(mins / 60).toFixed(1)}h` : `${mins}m`;
      const summary =
        d.tool === 'dateRange'
          ? `Δ Time: ${timeStr}`
          : `${isUp ? '+' : ''}${formatPrice(delta, vp.symbol)} (${isUp ? '+' : ''}${pct.toFixed(2)}%) · ${timeStr}`;

      ctx.font = '600 11px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(summary).width;
      const bx = x + w * 0.5 - tw * 0.5 - 8;
      const by = isUp ? y - 24 : y + h + 6;
      ctx.fillStyle = color;
      ctx.fillRect(bx, by, tw + 16, 20);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(summary, bx + 8, by + 13.5);
      break;
    }

    case 'longPosition':
    case 'shortPosition': {
      const { isLong, entry, target, stop } = resolvePositionLevels(d);
      const leftX = Math.min(p0.x, p1.x);
      const width = Math.max(90, Math.abs(p1.x - p0.x));

      const yEntry = vp.priceToY(entry);
      const yTarget = vp.priceToY(target);
      const yStop = vp.priceToY(stop);

      // Profit zone
      ctx.fillStyle = 'rgba(14, 203, 129, 0.22)';
      ctx.fillRect(leftX, Math.min(yEntry, yTarget), width, Math.abs(yTarget - yEntry));
      ctx.strokeStyle = '#0ECB81';
      ctx.strokeRect(leftX, Math.min(yEntry, yTarget), width, Math.abs(yTarget - yEntry));

      // Loss zone
      ctx.fillStyle = 'rgba(246, 70, 93, 0.22)';
      ctx.fillRect(leftX, Math.min(yEntry, yStop), width, Math.abs(yStop - yEntry));
      ctx.strokeStyle = '#F6465D';
      ctx.strokeRect(leftX, Math.min(yEntry, yStop), width, Math.abs(yStop - yEntry));

      const reward = Math.abs(target - entry);
      const risk = Math.max(1e-9, Math.abs(entry - stop));
      const rr = (reward / risk).toFixed(2);
      const label = `${isLong ? 'LONG' : 'SHORT'}  R:R ${rr}  ·  Target ${formatPrice(target, vp.symbol)}  ·  Stop ${formatPrice(stop, vp.symbol)}`;
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(leftX, yEntry - 10, tw + 12, 18);
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(label, leftX + 6, yEntry + 2);
      break;
    }
  }

  // Draw interactive anchor handles when selected or drafting
  if (isSelected || isDraft) {
    ctx.setLineDash([]);
    for (const pt of pts) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#3B82F6';
      ctx.stroke();
    }
  }

  ctx.restore();
}
