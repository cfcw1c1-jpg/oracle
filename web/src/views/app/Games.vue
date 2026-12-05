<script setup>
import { ArrowLeft, ArrowRight, Disc3 } from 'lucide-vue-next';
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHead from '@/components/PageHead.vue';
import Roulette from '@/components/games/Roulette.vue';

// Each game is a card; opening one shows its component below. To add a game,
// add an entry here with its component (and any props). The open game is kept
// in the URL (?game=key) so Back and refresh work.
const GAMES = [
  {
    key: 'roulette',
    title: 'Roulette',
    description: "Spin a wheel of an activity's attendees to draw names for raffles, prizes or volunteers. Choose whether a drawn member leaves the wheel or stays in for the next spin.",
    icon: Disc3,
    component: Roulette,
  },
];

const route = useRoute();
const router = useRouter();

const openGame = computed(() => GAMES.find((game) => game.key === route.query.game) ?? null);

function open(key) {
  router.push({ query: { ...route.query, game: key } });
}

function close() {
  const { game: _game, ...rest } = route.query;
  router.push({ query: rest });
}
</script>

<template>
  <div class="page">
    <template v-if="openGame">
      <div><button class="link-btn" @click="close"><ArrowLeft :size="14" />All games</button></div>
      <PageHead :title="openGame.title" :subtitle="openGame.description" />
      <component :is="openGame.component" :key="openGame.key" v-bind="openGame.props ?? {}" />
    </template>
    <template v-else>
      <PageHead title="Games" subtitle="Fun activities for gatherings, using the attendees of your chapter's activities." />
      <div class="game-grid">
        <button v-for="game in GAMES" :key="game.key" class="card game-card" @click="open(game.key)">
          <span class="icon-chip"><component :is="game.icon" :size="18" /></span>
          <span class="game-title">{{ game.title }}</span>
          <span class="game-desc">{{ game.description }}</span>
          <span class="game-open">Play<ArrowRight :size="14" /></span>
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.game-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; }
.game-card { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 20px; text-align: left; font: inherit; color: inherit; cursor: pointer; transition: transform 0.25s, box-shadow 0.3s, border-color 0.25s; }
.game-card:hover { transform: translateY(-3px); border-color: var(--accent); }
.game-card:focus-visible { outline: none; box-shadow: var(--focus-ring); border-color: var(--primary); }
.game-title { font-size: 15px; font-weight: var(--fw-heading); margin-top: 4px; }
.game-desc { font-size: 12.5px; color: var(--muted); line-height: 1.5; flex: 1; }
.game-open { display: inline-flex; align-items: center; gap: 4px; margin-top: 6px; font-size: 12.5px; font-weight: var(--fw-medium); color: var(--link); }
@media (prefers-reduced-motion: reduce) { .game-card, .game-card:hover { transition: none; transform: none; } }
</style>
