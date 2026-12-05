<script setup>
import { useDisplay } from './displayContext';

const display = useDisplay();
</script>

<template>
  <div class="foot">
    <span class="status" :class="display.status.value"><span class="dot" />{{ display.status.value === 'live' ? (display.heard.value ? 'Live' : 'Connected, waiting for the host') : display.status.value === 'error' ? 'Reconnecting…' : 'Connecting…' }}</span>
    <span v-if="display.sound.value && !display.tapped.value" class="tap">Tap the screen once to turn on sound</span>
    <span class="brand"><img src="/oracle-logo.png" alt="" />ORACLE</span>
  </div>
</template>

<style scoped>
.foot { width: 100%; margin-top: auto; padding-top: 8px; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 12px; opacity: 0.8; color: #fff; }
.status { display: inline-flex; align-items: center; gap: 6px; }
.status .dot { width: 8px; height: 8px; border-radius: 50%; background: #f59e0b; }
.status.live .dot { background: #22c55e; box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.25); }
.status.error .dot { background: #ef4444; }
.tap { padding: 4px 10px; border-radius: 999px; background: rgba(250, 204, 21, 0.15); color: #fde68a; }
.brand { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; letter-spacing: 2px; }
.brand img { width: 18px; height: 16px; object-fit: contain; }
</style>
