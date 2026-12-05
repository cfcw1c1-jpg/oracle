<script setup>
import { onBeforeUnmount, ref } from 'vue';

// A confetti burst over its parent (which needs position: relative).
const COLORS = ['#e11d48', '#f59e0b', '#2563eb', '#16a34a', '#9333ea', '#06b6d4', '#ea580c', '#db2777', '#facc15'];
const canvasEl = ref(null);
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
let frame = 0;

function burst({ count = 180, originY = 0.42 } = {}) {
  const canvas = canvasEl.value;
  const parent = canvas?.parentElement;
  if (!canvas || !parent || reducedMotion) return;
  const width = parent.clientWidth;
  const height = parent.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const pieces = Array.from({ length: count }, () => ({
    x: width / 2 + (Math.random() - 0.5) * 120,
    y: height * originY,
    vx: (Math.random() - 0.5) * 18,
    vy: -6 - Math.random() * 13,
    size: 5 + Math.random() * 8,
    spin: Math.random() * Math.PI,
    spinSpeed: (Math.random() - 0.5) * 0.4,
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    round: Math.random() < 0.3,
  }));
  const startAt = performance.now();
  cancelAnimationFrame(frame);
  const step = (now) => {
    const elapsed = now - startAt;
    context.clearRect(0, 0, width, height);
    pieces.forEach((piece) => {
      piece.vy += 0.32;
      piece.vx *= 0.985;
      piece.x += piece.vx;
      piece.y += piece.vy;
      piece.spin += piece.spinSpeed;
      context.save();
      context.globalAlpha = Math.max(0, 1 - elapsed / 3800);
      context.translate(piece.x, piece.y);
      context.rotate(piece.spin);
      context.fillStyle = piece.color;
      if (piece.round) {
        context.beginPath();
        context.arc(0, 0, piece.size / 2.4, 0, Math.PI * 2);
        context.fill();
      } else {
        context.fillRect(-piece.size / 2, -piece.size / 4, piece.size, piece.size / 2);
      }
      context.restore();
    });
    if (elapsed < 3800) frame = requestAnimationFrame(step);
    else context.clearRect(0, 0, width, height);
  };
  frame = requestAnimationFrame(step);
}

onBeforeUnmount(() => cancelAnimationFrame(frame));
defineExpose({ burst });
</script>

<template>
  <canvas ref="canvasEl" class="confetti" aria-hidden="true" />
</template>

<style scoped>
.confetti { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 20; }
</style>
