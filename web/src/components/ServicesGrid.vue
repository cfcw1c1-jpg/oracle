<script setup>
// Phone-only grid of every page the person can open, beyond the three bottom tabs.
import { ChevronRight } from 'lucide-vue-next';
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { servicesFor } from '@/lib/navigation';
import { canView, sessionState } from '@/stores/session';

const router = useRouter();
const services = computed(() => servicesFor(sessionState.access?.roleName, canView));
const badges = computed(() => ({ memberChangeQueue: sessionState.pendingChangeRequests }));
const TONES = ['violet', 'green', 'amber', 'red', 'blue'];
</script>

<template>
  <section v-if="services.length" class="services" aria-labelledby="services-title">
    <h2 id="services-title" class="services-title">Services</h2>
    <div class="services-grid">
      <button v-for="(item, index) in services" :key="item.key" class="service" :class="`tone-${TONES[index % TONES.length]}`" @click="router.push(`/${item.key}`)">
        <span class="service-icon"><component :is="item.icon" :size="18" /></span>
        <span class="service-label">{{ item.label }}</span>
        <span v-if="badges[item.key]" class="badge">{{ badges[item.key] > 9 ? '9+' : badges[item.key] }}</span>
        <ChevronRight :size="16" class="service-chev" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.services { display: none; }
/* Phones: one card like the list cards (white, rounded, a coloured bar on the
   left, the title over a divider), each page a full-width line. */
@media (max-width: 767.98px) {
  .services {
    display: flex; flex-direction: column; padding: 14px 16px 6px 20px; background: var(--surface); border-radius: 14px;
    box-shadow: inset 5px 0 0 var(--primary), 0 1px 2px rgba(15, 23, 42, 0.05), 0 6px 18px rgba(15, 23, 42, 0.06);
  }
  .services-title { margin: 0; padding-bottom: 10px; border-bottom: 1px solid var(--line); font-size: 16px; font-weight: 600; color: var(--ink); }
  .services-grid { display: flex; flex-direction: column; }
  .service {
    display: grid; grid-template-columns: 36px minmax(0, 1fr) auto auto; align-items: center; column-gap: 12px;
    min-height: 54px; padding: 9px 0; border: 0; border-bottom: 1px dashed var(--line); background: none; color: var(--ink); text-align: left;
    transition: background 0.2s, transform 0.15s;
  }
  .service:last-child { border-bottom: 0; }
  .service:active { transform: scale(0.98); background: var(--surface-hover); }
  .service-icon { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; background: color-mix(in srgb, var(--tone) 14%, transparent); color: var(--tone); }
  .service-label { font-size: 14.5px; font-weight: 500; line-height: 1.35; overflow-wrap: anywhere; }
  .service-chev { color: var(--muted); }
  .service .badge { position: static; }
  .tone-violet { --tone: #9333ea; } .tone-green { --tone: #16a34a; } .tone-amber { --tone: #d97706; } .tone-red { --tone: #dc2626; } .tone-blue { --tone: #2563eb; }
}
@media (prefers-reduced-motion: reduce) { .service { transition: none; } }
</style>
