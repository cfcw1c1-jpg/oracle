<script setup>
import {
  ArrowLeft, ArrowRight, Brain, Cake, CircleQuestionMark, Dices, Disc3, Gift, HeartHandshake, MessageSquareText, MonitorPlay, Smartphone, Users,
} from 'lucide-vue-next';
import { computed, defineAsyncComponent } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHead from '@/components/PageHead.vue';
import { provideGameHost } from '@/composables/useGameHost';

// Each game is a card; opening one shows its component below. To add a game,
// add an entry here with its component. The open game is kept in the URL
// (?game=key) so Back and refresh work.
//
// Every game can show on the display screen (one link for all games); games
// marked `phones` are also played on phones through the players' link.
const GAMES = [
  { key: 'roulette', title: 'Roulette', icon: Disc3, component: () => import('@/components/games/Roulette.vue'),
    description: "Spin a wheel of an activity's attendees to draw names. Choose whether a drawn member leaves the wheel or stays in." },
  { key: 'raffle', title: 'Prize Raffle', icon: Gift, component: () => import('@/components/games/PrizeRaffle.vue'),
    description: 'Draw winners for a list of prizes, from the smallest up to the grand prize. Skip anyone not present and the prize is drawn again.' },
  { key: 'teams', title: 'Team Picker', icon: Users, component: () => import('@/components/games/TeamPicker.vue'),
    description: 'Split attendees into balanced teams, keeping households together and spreading areas, then reveal them on screen one name at a time.' },
  { key: 'bingo', title: 'Bingo', icon: Dices, phones: true, component: () => import('@/components/games/Bingo.vue'),
    description: 'Draw the balls on the big screen. Attendees get their own card on their phone (or printed) and claims are checked automatically.' },
  { key: 'whoami', title: 'Who Am I?', icon: CircleQuestionMark, component: () => import('@/components/games/WhoAmI.vue'),
    description: 'A mystery attendee is described one clue at a time (year joined, service, birthday month, area…) until the room guesses who.' },
  { key: 'couple', title: "Couple's Quiz", icon: HeartHandshake, phones: true, component: () => import('@/components/games/CoupleQuiz.vue'),
    description: 'Husband and wife answer the same question on their own phones; the screen reveals both answers and you score the matches.' },
  { key: 'spotlight', title: 'Celebrants Spotlight', icon: Cake, component: () => import('@/components/games/Spotlight.vue'),
    description: "This month's birthday and wedding anniversary celebrants on the big screen, as a slideshow or all together." },
  { key: 'quiz', title: 'Live Quiz', icon: Brain, phones: true, component: () => import('@/components/games/LiveQuiz.vue'),
    description: 'Multiple-choice questions answered on phones against the clock, with a live leaderboard. Comes with Bible trivia to start.' },
  { key: 'poll', title: 'Live Poll', icon: MessageSquareText, phones: true, component: () => import('@/components/games/LivePoll.vue'),
    description: 'Ask a question and watch the answers arrive live on the screen, as bars or a word cloud. Hide any answer before it shows.' },
].map((game) => ({ ...game, component: defineAsyncComponent(game.component) }));

const route = useRoute();
const router = useRouter();
provideGameHost();

const openGame = computed(() => GAMES.find((game) => game.key === route.query.game) ?? null);

function open(key) {
  router.push({ query: { ...route.query, game: key } });
}

function close() {
  const { game: _game, activity: _activity, day: _day, ...rest } = route.query;
  router.push({ query: rest });
}
</script>

<template>
  <div class="page">
    <template v-if="openGame">
      <div><button class="link-btn" @click="close"><ArrowLeft :size="14" />All games</button></div>
      <PageHead :title="openGame.title" :subtitle="openGame.description" />
      <component :is="openGame.component" :key="openGame.key" />
    </template>
    <template v-else>
      <PageHead title="Games" subtitle="Fun activities for gatherings. Every game can be shown on a projector or TV with one display link, and some are played on phones." />
      <div class="game-grid">
        <button v-for="game in GAMES" :key="game.key" class="card game-card" @click="open(game.key)">
          <span class="icon-chip"><component :is="game.icon" :size="18" /></span>
          <span class="game-title">{{ game.title }}</span>
          <span class="game-desc">{{ game.description }}</span>
          <span class="game-tags">
            <span class="pill"><MonitorPlay :size="11" />Big screen</span>
            <span v-if="game.phones" class="pill accent"><Smartphone :size="11" />Phones</span>
          </span>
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
.game-tags { display: flex; gap: 6px; flex-wrap: wrap; }
.game-open { display: inline-flex; align-items: center; gap: 4px; margin-top: 6px; font-size: 12.5px; font-weight: var(--fw-medium); color: var(--link); }
@media (prefers-reduced-motion: reduce) { .game-card, .game-card:hover { transition: none; transform: none; } }
</style>
