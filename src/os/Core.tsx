import { useEffect, useRef } from "react";

// Project rippling latitude bands and orbiting particles in perspective.
export function Core({ active, paused }: { active: boolean; paused: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!,
      c = canvas.getContext("2d")!;
    let frame = 0,
      last = -100,
      x = 0,
      y = 0;
    const move = (e: PointerEvent) => {
      x = e.clientX / innerWidth - 0.5;
      y = e.clientY / innerHeight - 0.5;
    };
    const draw = (now: number) => {
      if (!paused) frame = requestAnimationFrame(draw);
      if (now - last < 33 || document.hidden) return;
      last = now;
      const t = now * 0.00028 * (active ? 3 : 1),
        tau = 2 * Math.PI;
      c.setTransform(1, 0, 0, 1, 360, 300);
      c.clearRect(-360, -300, 720, 600);
      c.globalCompositeOperation = "lighter";
      const gradient = c.createLinearGradient(-180, -140, 155, 155);
      ["#54fff1", "#42b9ff", "#8466ff", "#fb75ed"].forEach((color, i) =>
        gradient.addColorStop(i / 3, color),
      );
      c.strokeStyle = gradient;
      c.fillStyle = gradient;
      const tilt = 0.38 + 0.28 * Math.sin(t) + y * 0.5;
      c.rotate(-0.4 + x * 0.38);
      for (let j = -38; j <= 38; j++) {
        const lat = j * 0.04,
          b = Math.cos(lat),
          a = Math.sin(lat);
        c.beginPath();
        for (let k = 0; k <= 152; k++) {
          const u = (k * tau) / 152 + t;
          const wave =
            Math.sin(3 * u + 4 * lat + t) * 0.105 +
            Math.sin(5 * lat - 2 * u - t) * 0.105;
          const r = 182 * (1 + wave * b + 0.04 * Math.sin(t * 3));
          const z = r * b * Math.sin(u),
            v = r * a;
          const depth = z * Math.cos(tilt) + v * Math.sin(tilt);
          const scale = 870 / (870 - depth);
          const px = r * b * Math.cos(u) * scale,
            py = (v * Math.cos(tilt) - z * Math.sin(tilt)) * scale;
          c.lineTo(px, py);
          if ((k + j) % 3 === 0) {
            c.globalAlpha = 0.51 + depth / 500;
            const size = 1.8 + depth / 170;
            c.fillRect(px, py, size, size);
          }
        }
        c.globalAlpha = 0.22 + 0.2 * Math.cos(j * 0.24 + t);
        c.lineWidth = 1.25;
        c.stroke();
      }
      for (let j = 0; j < 3; j++) {
        c.rotate(0.22);
        c.globalAlpha = 0.28;
        c.beginPath();
        c.ellipse(0, 0, 285 - j * 14, 69 + j * 13, 0, 0, tau);
        c.stroke();
        c.globalAlpha = 1;
        c.beginPath();
        const u = t * (j + 1) + j * 2;
        c.arc(
          (285 - j * 14) * Math.cos(u),
          (69 + j * 13) * Math.sin(u),
          4,
          0,
          tau,
        );
        c.fill();
      }
    };
    window.addEventListener("pointermove", move);
    draw(0);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
    };
  }, [active, paused]);
  return <canvas ref={ref} width="720" height="600" aria-hidden="true" />;
}
