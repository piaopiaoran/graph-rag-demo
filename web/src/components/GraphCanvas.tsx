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

/**
 * 零依赖力导向图：斥力 + 弹簧 + 向心。
 * 节点量在几百以内完全够用，也省掉 d3 依赖，面试时更好讲清楚算法。
 */
export default function GraphCanvas({ nodes, edges, height = 380, onSelect, selected }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bodiesRef = useRef<Body[]>([]);
  const edgeRef = useRef<GraphEdge[]>([]);
  const selectedRef = useRef<string | null>(null);

  useEffect(() => {
    selectedRef.current = selected ?? null;
  }, [selected]);

  // 结构变化时重建初始布局（圆环分布，保证可复现）
  useEffect(() => {
    const cx = 0;
    const cy = 0;
    const radius = Math.max(60, Math.min(220, nodes.length * 3.2));
    bodiesRef.current = nodes.map((n, i) => {
      const angle = (i / Math.max(1, nodes.length)) * Math.PI * 2;
      const jitter = ((i * 37) % 26) - 13;
      const deg = n.degree ?? n.mentions ?? 1;
      return {
        id: n.id,
        x: cx + Math.cos(angle) * (radius + jitter),
        y: cy + Math.sin(angle) * (radius + jitter),
        vx: 0,
        vy: 0,
        r: Math.min(20, 7 + Math.sqrt(deg) * 2.4),
        name: n.name,
        type: n.type,
        hit: Boolean(n.hit),
      };
    });
    edgeRef.current = edges.filter(
      (e) => nodes.some((n) => n.id === e.source) && nodes.some((n) => n.id === e.target)
    );
  }, [nodes, edges]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let last = 0;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.parentElement?.clientWidth ?? 640;
      canvas.width = w * dpr;
      canvas.height = height * dpr;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 28) return; // ~36fps 足够，别把 CPU 吃满
      last = now;

      const bodies = bodiesRef.current;
      const w = canvas.clientWidth;
      const h = height;
      const cx = w / 2;
      const cy = h / 2;

      // 1) 斥力
      for (let i = 0; i < bodies.length; i++) {
        for (let j = i + 1; j < bodies.length; j++) {
          const a = bodies[i];
          const b = bodies[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1) {
            dx = (Math.random() - 0.5) * 2;
            dy = (Math.random() - 0.5) * 2;
            d2 = 4;
          }
          const d = Math.sqrt(d2);
          const force = 2200 / d2;
          const fx = (dx / d) * force;
          const fy = (dy / d) * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      // 2) 弹簧（边长目标 90px）
      for (const e of edgeRef.current) {
        const a = bodies.find((b) => b.id === e.source);
        const b = bodies.find((c) => c.id === e.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (d - 96) * 0.012;
        const fx = (dx / d) * force;
        const fy = (dy / d) * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }

      // 3) 向心 + 阻尼 + 积分
      for (const b of bodies) {
        b.vx += (cx - b.x) * 0.0018;
        b.vy += (cy - b.y) * 0.0018;
        b.vx *= 0.86;
        b.vy *= 0.86;
        b.x += b.vx;
        b.y += b.vy;
        b.x = Math.max(b.r + 8, Math.min(w - b.r - 8, b.x));
        b.y = Math.max(b.r + 8, Math.min(h - b.r - 8, b.y));
      }

      // 4) 绘制
      ctx.clearRect(0, 0, w, h);

      ctx.lineWidth = 1;
      for (const e of edgeRef.current) {
        const a = bodies.find((b) => b.id === e.source);
        const b = bodies.find((c) => c.id === e.target);
        if (!a || !b) continue;
        ctx.strokeStyle = "rgba(120,150,180,0.22)";
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        if (w > 620) {
          ctx.fillStyle = "rgba(140,165,190,0.5)";
          ctx.font = "9px ui-monospace, monospace";
          ctx.fillText(e.type, (a.x + b.x) / 2 + 3, (a.y + b.y) / 2 - 3);
        }
      }

      for (const b of bodies) {
        const color = TYPE_COLORS[b.type] ?? TYPE_COLORS.Other;
        const isSel = selectedRef.current === b.id;
        if (b.hit || isSel) {
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.r + 6, 0, Math.PI * 2);
          ctx.fillStyle = isSel ? "rgba(53,211,169,0.22)" : "rgba(106,168,255,0.16)";
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.globalAlpha = b.hit || isSel ? 1 : 0.82;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = "rgba(8,12,16,0.9)";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.fillStyle = "rgba(220,232,244,0.92)";
        ctx.font = "11px -apple-system, PingFang SC, sans-serif";
        const label = b.name.length > 10 ? `${b.name.slice(0, 10)}…` : b.name;
        const tw = ctx.measureText(label).width;
        ctx.fillText(label, b.x - tw / 2, b.y + b.r + 13);
      }
    };

    raf = requestAnimationFrame(tick);

    const onClick = (ev: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      let hit: string | null = null;
      for (const b of bodiesRef.current) {
        if ((b.x - x) ** 2 + (b.y - y) ** 2 <= (b.r + 5) ** 2) {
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