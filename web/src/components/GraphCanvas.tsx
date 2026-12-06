import { useEffect, useRef } from "react";
import type { GraphEdge, GraphNode } from "../lib/types";

export const TYPE_COLORS: Record<string, string> = {
  Person: "#6aa8ff",
  Org: "#35d3a9",
  Product: "#f0b45a",
  Concept: "#b28bff",
  Event: "#f87171",
  Policy: "#7dd3fc",
  Metric: "#f472b6",
  Other: "#8b9bb0",
};

interface Props {
  nodes: GraphNode[];
  edges: GraphEdge[];
  height?: number;
  onSelect?: (id: string | null) => void;
  selected?: string | null;
}

interface Body {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  name: string;
  type: string;
  hit: boolean;
}

/** 一步物理积分：斥力 + 弹簧 + 向心 + 阻尼。世界坐标以原点为中心。 */
function stepPhysics(bodies: Body[], edges: GraphEdge[]) {
  if (!bodies.length) return;

  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let d2 = dx * dx + dy * dy;
      if (d2 < 1) {
        dx = ((i * 13) % 7) - 3 || 1;
        dy = ((j * 17) % 7) - 3 || 1;
        d2 = dx * dx + dy * dy;
      }
      const d = Math.sqrt(d2);
      const force = 2600 / d2;
      const fx = (dx / d) * force;
      const fy = (dy / d) * force;
      a.vx -= fx;
      a.vy -= fy;
      b.vx += fx;
      b.vy += fy;
    }
  }

  for (const e of edges) {
    const a = bodies.find((b) => b.id === e.source);
    const b = bodies.find((c) => c.id === e.target);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const force = (d - 100) * 0.014;
    const fx = (dx / d) * force;
    const fy = (dy / d) * force;
    a.vx += fx;
    a.vy += fy;
    b.vx -= fx;
    b.vy -= fy;
  }

  for (const b of bodies) {
    b.vx += -b.x * 0.0022;
    b.vy += -b.y * 0.0022;
    b.vx *= 0.86;
    b.vy *= 0.86;
    b.x += b.vx;
    b.y += b.vy;
  }
}

/** 按包围盒（含半径与标签预留）算出让图铺满画布的缩放比。 */
function fitScale(bodies: Body[], w: number, h: number) {
  if (!bodies.length) return 1;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const b of bodies) {
    minX = Math.min(minX, b.x - b.r - 26);
    maxX = Math.max(maxX, b.x + b.r + 26);
    minY = Math.min(minY, b.y - b.r - 10);
    maxY = Math.max(maxY, b.y + b.r + 20);
  }
  const bw = Math.max(80, maxX - minX);
  const bh = Math.max(80, maxY - minY);
  const availW = Math.max(120, w - 72);
  const availH = Math.max(120, h - 84);
  return Math.max(0.22, Math.min(1.5, Math.min(availW / bw, availH / bh)));
}

/**
 * 零依赖力导向图：斥力 + 弹簧 + 向心 + 自动取景。
 * 布局先在构建时同步收敛（不会出现"爆开再收拢"），之后只做微调，
 * 节点量几百以内足够，也省掉 d3 依赖，面试时能把算法讲清楚。
 */
export default function GraphCanvas({ nodes, edges, height = 380, onSelect, selected }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bodiesRef = useRef<Body[]>([]);
  const edgeRef = useRef<GraphEdge[]>([]);
  const selectedRef = useRef<string | null>(null);
  const viewRef = useRef({ scale: 1 });
  const sizeRef = useRef({ w: 720, h: height });

  useEffect(() => {
    selectedRef.current = selected ?? null;
  }, [selected]);

  // 结构变化时重建布局：圆环初始化 → 同步跑 220 步物理 → 直接算出取景比例
  useEffect(() => {
    const n = Math.max(1, nodes.length);
    const radius = Math.max(90, Math.min(320, 30 * Math.sqrt(n)));
    const bodies: Body[] = nodes.map((node, i) => {
      const angle = (i / n) * Math.PI * 2 + (i % 7) * 0.03;
      const jitter = ((i * 37) % 40) - 20;
      const deg = node.degree ?? node.mentions ?? 1;
      return {
        id: node.id,
        x: Math.cos(angle) * (radius + jitter),
        y: Math.sin(angle) * (radius + jitter),
        vx: 0,
        vy: 0,
        r: Math.min(26, 10 + Math.sqrt(deg) * 3.2),
        name: node.name,
        type: node.type,
        hit: Boolean(node.hit),
      };
    });
    const ids = new Set(nodes.map((x) => x.id));
    const keptEdges = edges.filter((e) => ids.has(e.source) && ids.has(e.target));

    for (let k = 0; k < 220; k++) stepPhysics(bodies, keptEdges);

    bodiesRef.current = bodies;
    edgeRef.current = keptEdges;

    const w = canvasRef.current?.parentElement?.clientWidth ?? sizeRef.current.w;
    sizeRef.current = { w, h: height };
    viewRef.current.scale = fitScale(bodies, w, height);
  }, [nodes, edges, height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let last = 0;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.parentElement?.clientWidth ?? 720;
      sizeRef.current = { w, h: height };
      canvas.width = w * dpr;
      canvas.height = height * dpr;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const draw = () => {
      const bodies = bodiesRef.current;
      const w = sizeRef.current.w;
      const s = viewRef.current.scale;
      ctx.clearRect(0, 0, w, height);
      ctx.save();
      ctx.translate(w / 2, height / 2 - 8);
      ctx.scale(s, s);

      ctx.lineWidth = 1 / s;
      for (const e of edgeRef.current) {
        const a = bodies.find((b) => b.id === e.source);
        const b = bodies.find((c) => c.id === e.target);
        if (!a || !b) continue;
        ctx.strokeStyle = "rgba(120,150,180,0.22)";
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        if (s > 0.75 && w > 620) {
          ctx.fillStyle = "rgba(140,165,190,0.45)";
          ctx.font = "9px ui-monospace, monospace";
          ctx.fillText(e.type, (a.x + b.x) / 2 + 3, (a.y + b.y) / 2 - 3);
        }
      }

      for (const b of bodies) {
        const isSel = selectedRef.current === b.id;
        const color = TYPE_COLORS[b.type] ?? TYPE_COLORS.Other;
        if (b.hit || isSel) {
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.r + 7, 0, Math.PI * 2);
          ctx.fillStyle = isSel ? "rgba(53,211,169,0.22)" : "rgba(106,168,255,0.16)";
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.globalAlpha = b.hit || isSel ? 1 : 0.85;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = "rgba(8,12,16,0.9)";
        ctx.lineWidth = 1.5 / s;
        ctx.stroke();

        // 密集时只给大节点/命中节点打标，避免文字糊成一团
        const showLabel = b.r >= 9.5 || b.hit || isSel || s > 1.05;
        if (!showLabel) continue;
        const label = b.name.length > 10 ? `${b.name.slice(0, 10)}…` : b.name;
        ctx.font = "11px -apple-system, PingFang SC, sans-serif";
        ctx.textAlign = "center";
        const ty = b.y + b.r + 13;
        ctx.lineWidth = 3 / s;
        ctx.strokeStyle = "rgba(10,14,18,0.85)";
        ctx.strokeText(label, b.x, ty);
        ctx.fillStyle = isSel ? "#9df5d8" : "rgba(220,232,244,0.94)";
        ctx.fillText(label, b.x, ty);
        ctx.textAlign = "start";
      }

      ctx.restore();
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 33) return; // ~30fps 足够，别把 CPU 吃满
      last = now;

      // 布局已预收敛，这里只做轻微松弛 + 取景平滑，避免长跑抖动
      stepPhysics(bodiesRef.current, edgeRef.current);
      const target = fitScale(bodiesRef.current, sizeRef.current.w, height);
      viewRef.current.scale += (target - viewRef.current.scale) * 0.12;

      draw();
    };

    raf = requestAnimationFrame(tick);

    const onClick = (ev: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const s = viewRef.current.scale;
      const x = (ev.clientX - rect.left - rect.width / 2) / s;
      const y = (ev.clientY - rect.top - rect.height / 2 + 8) / s;
      let hit: string | null = null;
      for (const b of bodiesRef.current) {
        if ((b.x - x) ** 2 + (b.y - y) ** 2 <= (b.r + 6 / s) ** 2) {
          hit = b.id;
          break;
        }
      }
      onSelect?.(hit);
    };
    canvas.addEventListener("click", onClick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("click", onClick);
    };
  }, [height, onSelect]);

  const types = Array.from(new Set(nodes.map((n) => n.type)));

  return (
    <div className="canvas-wrap">
      <canvas ref={canvasRef} />
      <div className="canvas-legend">
        {types.map((t) => (
          <span className="legend-item" key={t}>
            <i className="legend-swatch" style={{ background: TYPE_COLORS[t] ?? TYPE_COLORS.Other }} />
            {t}
          </span>
        ))}
      </div>
    </div>
  );
}