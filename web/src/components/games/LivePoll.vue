<script setup>
import { ChartColumn, Eye, EyeOff, Lock, LockOpen, MessageSquareText, Plus, RotateCcw, Trash2 } from 'lucide-vue-next';
import { computed, reactive, watch } from 'vue';
import LivePanel from '@/components/games/LivePanel.vue';
import { useGameHost } from '@/composables/useGameHost';
import { confirmAction } from '@/lib/data';
import { loadSaved, normalizeKey, saveLocal } from '@/lib/gameKit';
import './gameHost.css';

// Live Poll: a question answered on phones, shown live on the display screen
// as bars (choices) or a word cloud (short answers). Words can be hidden
// before or after they reach the screen.
const STORE_KEY = 'oracle-live-poll:v1';
const saved = loadSaved(STORE_KEY, {});
const poll = reactive({
  question: 'What are you most thankful for this year?', kind: 'words', options: ['Family', 'Community', 'Health', 'Provision'],
  open: false, showResults: true, moderate: false, votes: {}, words: {}, hidden: [], approved: [], round: 1,
  ...saved,
});
watch(poll, () => saveLocal(STORE_KEY, poll), { deep: true });

const voters = computed(() => Object.keys(poll.kind === 'choice' ? poll.votes : poll.words).length);
const counts = computed(() => poll.options.map((_, index) => Object.values(poll.votes).filter((vote) => vote === index).length));
// Words grouped by their normalised spelling, most common first.
const allWords = computed(() => {
  const groups = new Map();
  Object.values(poll.words).flat().forEach((text) => {
    const key = normalizeKey(text);
    if (!key) return;
    const group = groups.get(key) ?? { key, text, count: 0 };
    group.count += 1;
    groups.set(key, group);
  });
  return [...groups.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
});
const hiddenSet = computed(() => new Set(poll.hidden));
const approvedSet = computed(() => new Set(poll.approved));
const isShown = (word) => !hiddenSet.value.has(word.key) && (!poll.moderate || approvedSet.value.has(word.key));
const shownWords = computed(() => allWords.value.filter(isShown));

function toggleWord(word) {
  if (poll.moderate && !approvedSet.value.has(word.key) && !hiddenSet.value.has(word.key)) {
    poll.approved.push(word.key);
    return;
  }
  poll.hidden = hiddenSet.value.has(word.key) ? poll.hidden.filter((key) => key !== word.key) : [...poll.hidden, word.key];
}
function clearResults() {
  if (voters.value && !confirmAction('Clear the answers?', 'Every answer so far is removed and phones can answer again.')) return;
  Object.assign(poll, { votes: {}, words: {}, hidden: [], approved: [], round: poll.round + 1 });
}
function addOption() {
  if (poll.options.length < 8) poll.options.push('');
}
function removeOption(index) {
  poll.options.splice(index, 1);
  poll.votes = Object.fromEntries(Object.entries(poll.votes).filter(([, vote]) => vote !== index).map(([id, vote]) => [id, vote > index ? vote - 1 : vote]));
}
watch(() => poll.kind, () => { poll.open = false; });

const host = useGameHost(() => ({
  game: 'poll',
  title: 'Live Poll',
  subtitle: poll.open ? 'Answer on your phone' : 'Answers are closed',
  question: poll.question,
  kind: poll.kind,
  options: poll.kind === 'choice' ? poll.options : [],
  open: poll.open,
  round: poll.round,
  showResults: poll.showResults,
  total: voters.value,
  counts: poll.showResults && poll.kind === 'choice' ? counts.value : null,
  words: poll.showResults && poll.kind === 'words' ? shownWords.value.slice(0, 80).map(({ text, count }) => ({ text, count })) : [],
}));
watch(() => [poll.question, poll.kind, poll.options, poll.open, poll.showResults, poll.round, counts.value, shownWords.value, voters.value], () => host?.publish(), { deep: true });

host?.on('vote', (message) => {
  if (!poll.open || poll.kind !== 'choice' || message.round !== poll.round) return;
  const choice = Number(message.choice);
  if (Number.isInteger(choice) && choice >= 0 && choice < poll.options.length) poll.votes[message.from] = choice;
});
host?.on('words', (message) => {
  if (!poll.open || poll.kind !== 'words' || message.round !== poll.round) return;
  const list = (Array.isArray(message.words) ? message.words : []).map((text) => String(text).replace(/\s+/g, ' ').trim().slice(0, 30)).filter(Boolean).slice(0, 3);
  poll.words[message.from] = list;
});
</script>

<template>
  <div class="gh">
    <div class="gh-layout">
      <div class="gh-main">
        <section class="gh-hero">
          <div class="gh-panel-head">
            <h3 class="gh-big-title"><component :is="poll.kind === 'choice' ? ChartColumn : MessageSquareText" :size="18" /> Live Poll · {{ voters }} answer{{ voters === 1 ? '' : 's' }}</h3>
            <span class="state" :class="{ open: poll.open }">{{ poll.open ? 'Open for answers' : 'Closed' }}</span>
          </div>
          <input v-model="poll.question" class="input q-input" placeholder="Your question" aria-label="Question" />
          <div class="gh-row">
            <button class="btn btn-primary" @click="poll.open = !poll.open"><component :is="poll.open ? Lock : LockOpen" :size="14" />{{ poll.open ? 'Close answers' : 'Open answers' }}</button>
            <button class="btn" @click="poll.showResults = !poll.showResults"><component :is="poll.showResults ? EyeOff : Eye" :size="14" />{{ poll.showResults ? 'Hide results on screen' : 'Show results on screen' }}</button>
            <button class="btn" @click="clearResults"><RotateCcw :size="14" />Clear answers</button>
          </div>
          <div v-if="poll.kind === 'choice'" class="bars">
            <div v-for="(option, index) in poll.options" :key="index" class="bar-row">
              <span class="bar-label">{{ option || `Option ${index + 1}` }}</span>
              <span class="bar"><span :style="{ width: `${voters ? (counts[index] / voters) * 100 : 0}%` }" /></span>
              <strong>{{ counts[index] }}</strong>
            </div>
          </div>
        </section>

        <section v-if="poll.kind === 'words'" class="card gh-panel">
          <div class="gh-panel-head">
            <h3 class="gh-title">Answers ({{ allWords.length }})</h3>
            <label class="check"><input v-model="poll.moderate" type="checkbox" />Approve each answer before it shows</label>
          </div>
          <p class="gh-tiny">{{ poll.moderate ? 'Click an answer to approve it for the screen; click again to hide it.' : 'Click an answer to hide it from the screen.' }}</p>
          <div class="words">
            <button v-for="word in allWords" :key="word.key" class="word" :class="{ shown: isShown(word), hidden: hiddenSet.has(word.key) }" @click="toggleWord(word)">
              {{ word.text }}<small>{{ word.count }}</small>
            </button>
            <p v-if="!allWords.length" class="gh-tiny">No answers yet. Open answers, then people answer from their phones.</p>
          </div>
        </section>
      </div>
      <aside class="gh-side">
        <LivePanel v-if="host" :host="host" players />
        <section class="card gh-panel">
          <h3 class="gh-title">Type of poll</h3>
          <div class="gh-seg">
            <button :class="{ on: poll.kind === 'words' }" @click="poll.kind = 'words'"><MessageSquareText :size="13" />Word cloud</button>
            <button :class="{ on: poll.kind === 'choice' }" @click="poll.kind = 'choice'"><ChartColumn :size="13" />Choices</button>
          </div>
          <p class="gh-tiny">{{ poll.kind === 'words' ? 'Each phone can send up to 3 short answers. The most common ones show biggest.' : 'Each phone picks one choice and can change it while answers are open.' }}</p>
          <template v-if="poll.kind === 'choice'">
            <div v-for="(option, index) in poll.options" :key="index" class="gh-input-row">
              <input v-model="poll.options[index]" class="input" :placeholder="`Option ${index + 1}`" />
              <button class="gh-icon-btn" :disabled="poll.options.length <= 2" aria-label="Remove option" @click="removeOption(index)"><Trash2 :size="13" /></button>
            </div>
            <button class="btn btn-sm" :disabled="poll.options.length >= 8" @click="addOption"><Plus :size="13" />Add option</button>
          </template>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.q-input { font-size: 18px; font-weight: 700; background: rgba(255,255,255,0.95); }
.state { font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,0.12); }
.state.open { background: #22c55e; }
.bars { display: flex; flex-direction: column; gap: 6px; }
.bar-row { display: grid; grid-template-columns: 140px 1fr 36px; gap: 10px; align-items: center; }
.bar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bar { height: 14px; border-radius: 999px; background: rgba(255,255,255,0.12); overflow: hidden; }
.bar span { display: block; height: 100%; background: #facc15; transition: width 0.5s ease; }
.words { display: flex; flex-wrap: wrap; gap: 6px; }
.word { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; border: 1px dashed var(--line); background: var(--surface); color: var(--muted); font: inherit; font-size: 13px; cursor: pointer; }
.word small { font-weight: 700; }
.word.shown { border-style: solid; border-color: var(--primary); color: var(--ink); }
.word.hidden { text-decoration: line-through; opacity: 0.6; }
</style>
