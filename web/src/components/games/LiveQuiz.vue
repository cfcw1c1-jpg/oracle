<script setup>
import { Brain, ChevronRight, Flag, Play, Plus, RotateCcw, Square, Trash2, Trophy, UserX } from 'lucide-vue-next';
import { computed, onBeforeUnmount, reactive, watch } from 'vue';
import LivePanel from '@/components/games/LivePanel.vue';
import { useGameHost } from '@/composables/useGameHost';
import { confirmAction } from '@/lib/data';
import { loadSaved, randomId, saveLocal } from '@/lib/gameKit';
import './gameHost.css';

// Live Quiz: multiple-choice questions on the display screen, answered on
// phones against the clock. Right answers score 500 to 1000 points (faster is
// more), with a leaderboard after each question.
const SAMPLE = [
  ['Who built the ark?', ['Moses', 'Noah', 'Abraham', 'David'], 1],
  ['How many apostles did Jesus choose?', ['7', '10', '12', '40'], 2],
  ['Where was Jesus born?', ['Bethlehem', 'Nazareth', 'Jerusalem', 'Capernaum'], 0],
  ['Who was swallowed by a great fish?', ['Peter', 'Elijah', 'Daniel', 'Jonah'], 3],
  ['What is the first book of the Bible?', ['Exodus', 'Genesis', 'Matthew', 'Psalms'], 1],
  ['Who defeated Goliath?', ['Saul', 'Samson', 'David', 'Joshua'], 2],
  ['At the wedding in Cana, Jesus turned water into…', ['Wine', 'Milk', 'Oil', 'Honey'], 0],
  ['For how many days and nights did it rain in the great flood?', ['7', '12', '100', '40'], 3],
  ['Who denied Jesus three times?', ['Judas', 'Peter', 'John', 'Thomas'], 1],
  ['Which sea did Moses part?', ['Dead Sea', 'Sea of Galilee', 'Red Sea', 'Mediterranean Sea'], 2],
].map(([text, choices, correct]) => ({ id: randomId(), text, choices, correct, seconds: 20 }));

const STORE_KEY = 'oracle-live-quiz:v1';
const saved = loadSaved(STORE_KEY, {});
const quiz = reactive({ questions: SAMPLE, index: 0, phase: 'lobby', players: {}, answers: {}, startedAt: 0, ...saved });
// A refresh during a question ends it (its clock is gone).
if (quiz.phase === 'question') quiz.phase = 'result';
// Players from an earlier visit count again only once their phone rejoins
// (open phones rejoin by themselves), so a question can still end early.
Object.values(quiz.players).forEach((player) => { player.active = false; });
watch(quiz, () => saveLocal(STORE_KEY, quiz), { deep: true });

const question = computed(() => quiz.questions[quiz.index] ?? null);
const allPlayers = computed(() => Object.entries(quiz.players).map(([id, player]) => ({ id, ...player })));
const players = computed(() => allPlayers.value.filter((player) => player.active));
const answersNow = computed(() => quiz.answers[question.value?.id] ?? {});
const answeredCount = computed(() => Object.keys(answersNow.value).length);
const counts = computed(() => (question.value?.choices ?? []).map((_, choice) => Object.values(answersNow.value).filter((answer) => answer.choice === choice).length));
const scoreOf = (id) => Object.values(quiz.answers).reduce((total, perQuestion) => total + (perQuestion[id]?.points ?? 0), 0);
const leaderboard = computed(() => allPlayers.value.filter((player) => player.active || scoreOf(player.id) > 0).map((player) => ({ id: player.id, name: player.name, score: scoreOf(player.id) })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)));

// ---------- Flow ----------

let timer = 0;
const remainingMs = () => (quiz.phase === 'question' ? Math.max(0, quiz.startedAt + question.value.seconds * 1000 - Date.now()) : 0);

function openQuestion() {
  if (!question.value) return;
  quiz.answers[question.value.id] = {};
  quiz.startedAt = Date.now();
  quiz.phase = 'question';
  clearTimeout(timer);
  timer = setTimeout(endQuestion, question.value.seconds * 1000 + 300);
}
function endQuestion() {
  if (quiz.phase !== 'question') return;
  clearTimeout(timer);
  quiz.phase = 'result';
  // Each phone hears how it did: one message for all, as many separate
  // messages at once can go over Realtime's rate limit and be dropped.
  const ranks = new Map(leaderboard.value.map((entry, index) => [entry.id, index + 1]));
  const results = Object.fromEntries(players.value.map((player) => {
    const answer = answersNow.value[player.id];
    return [player.id, { answered: Boolean(answer), correct: Boolean(answer?.points), points: answer?.points ?? 0, total: scoreOf(player.id), rank: ranks.get(player.id), of: leaderboard.value.length }];
  }));
  host?.toPlayers({ type: 'results', questionId: question.value.id, results });
}
function showLeaderboard() {
  quiz.phase = 'leaderboard';
}
function next() {
  if (quiz.index < quiz.questions.length - 1) {
    quiz.index += 1;
    openQuestion();
  } else {
    quiz.phase = 'final';
  }
}
function restart() {
  if (!confirmAction('Start the quiz over?', 'Scores are cleared. Players stay joined.')) return;
  clearTimeout(timer);
  Object.assign(quiz, { index: 0, phase: 'lobby', answers: {}, startedAt: 0 });
}
onBeforeUnmount(() => clearTimeout(timer));

// Ends early once everyone has answered.
watch(answeredCount, (count) => { if (quiz.phase === 'question' && players.value.length && count >= players.value.length) endQuestion(); });

// ---------- Questions ----------

function addQuestion() {
  quiz.questions.push({ id: randomId(), text: '', choices: ['', '', '', ''], correct: 0, seconds: 20 });
}
function removeQuestion(index) {
  quiz.questions.splice(index, 1);
  if (quiz.index >= quiz.questions.length) quiz.index = Math.max(0, quiz.questions.length - 1);
}

// ---------- Phones ----------

const host = useGameHost(() => ({
  game: 'quiz',
  title: 'Live Quiz',
  subtitle: ['question', 'result', 'leaderboard'].includes(quiz.phase) ? `Question ${quiz.index + 1} of ${quiz.questions.length}` : '',
  phase: quiz.phase,
  index: quiz.index,
  total: quiz.questions.length,
  questionId: question.value?.id ?? null,
  question: ['question', 'result'].includes(quiz.phase) && question.value ? { text: question.value.text, choices: question.value.choices, seconds: question.value.seconds } : null,
  remainingMs: remainingMs(),
  answered: answeredCount.value,
  players: players.value.length,
  names: quiz.phase === 'lobby' ? players.value.slice(-60).map((player) => player.name) : [],
  counts: quiz.phase === 'result' ? counts.value : null,
  correct: quiz.phase === 'result' ? question.value?.correct : null,
  leaderboard: ['result', 'leaderboard', 'final'].includes(quiz.phase) ? leaderboard.value.slice(0, 10).map(({ name, score }) => ({ name, score })) : [],
}));
watch(() => [quiz.phase, quiz.index, answeredCount.value, players.value.length], () => host?.publish());

host?.on('join', (message) => {
  const name = String(message.name ?? '').trim().slice(0, 30);
  if (!name) {
    host.reply(message.from, { type: 'joined', ok: false, message: 'Enter your name.' });
    return;
  }
  quiz.players[message.from] = { name, active: true };
  host.reply(message.from, { type: 'joined', ok: true, name });
});
host?.on('answer', (message) => {
  if (quiz.phase !== 'question' || message.questionId !== question.value?.id || !quiz.players[message.from]?.active) return;
  const answers = quiz.answers[question.value.id];
  if (answers[message.from]) return; // first answer counts
  const choice = Number(message.choice);
  const elapsed = Date.now() - quiz.startedAt;
  const limit = question.value.seconds * 1000;
  const points = choice === question.value.correct && elapsed <= limit + 1500 ? Math.round(500 + 500 * Math.max(0, 1 - elapsed / limit)) : 0;
  answers[message.from] = { choice, elapsed, points };
});
function removePlayer(id) {
  delete quiz.players[id];
}
const COLORS = ['#e11d48', '#2563eb', '#f59e0b', '#16a34a'];
</script>

<template>
  <div class="gh">
    <div class="gh-layout">
      <div class="gh-main">
        <section class="gh-hero">
          <div class="gh-panel-head">
            <h3 class="gh-big-title"><Brain :size="18" /> Live Quiz · {{ { lobby: 'Lobby', question: `Question ${quiz.index + 1} is open`, result: `Answer to question ${quiz.index + 1}`, leaderboard: 'Leaderboard', final: 'Final results' }[quiz.phase] }}</h3>
            <span class="muted-light">{{ players.length }} player{{ players.length === 1 ? '' : 's' }}</span>
          </div>
          <template v-if="question && ['question', 'result'].includes(quiz.phase)">
            <p class="q">{{ question.text }}</p>
            <div class="choices">
              <div v-for="(choice, index) in question.choices" :key="index" class="choice" :class="{ correct: quiz.phase === 'result' && index === question.correct }" :style="{ '--c': COLORS[index] }">
                <span>{{ choice }}</span><strong v-if="quiz.phase === 'result'">{{ counts[index] }}</strong>
              </div>
            </div>
            <p class="muted-light">{{ answeredCount }} of {{ players.length }} answered<template v-if="quiz.phase === 'question'"> · correct answer: {{ question.choices[question.correct] }}</template></p>
          </template>
          <div class="gh-row">
            <button v-if="quiz.phase === 'lobby'" class="btn btn-primary" :disabled="!quiz.questions.length" @click="openQuestion"><Play :size="14" />Start the quiz</button>
            <button v-if="quiz.phase === 'question'" class="btn btn-primary" @click="endQuestion"><Square :size="14" />End question now</button>
            <button v-if="quiz.phase === 'result'" class="btn btn-primary" @click="showLeaderboard"><Trophy :size="14" />Show leaderboard</button>
            <button v-if="quiz.phase === 'leaderboard' || quiz.phase === 'result'" class="btn" :class="{ 'btn-primary': quiz.phase === 'leaderboard' }" @click="next">
              <component :is="quiz.index < quiz.questions.length - 1 ? ChevronRight : Flag" :size="14" />{{ quiz.index < quiz.questions.length - 1 ? 'Next question' : 'Final results' }}
            </button>
            <button class="btn" @click="restart"><RotateCcw :size="14" />Start over</button>
          </div>
        </section>

        <section class="card gh-panel">
          <h3 class="gh-title">Leaderboard</h3>
          <ol v-if="leaderboard.length" class="gh-list">
            <li v-for="(entry, index) in leaderboard" :key="entry.id"><span class="gh-num">#{{ index + 1 }}</span><span class="gh-grow">{{ entry.name }}</span><strong>{{ entry.score }}</strong>
              <button class="gh-icon-btn" title="Remove player" aria-label="Remove player" @click="removePlayer(entry.id)"><UserX :size="13" /></button>
            </li>
          </ol>
          <p v-else class="gh-tiny">Players join on their phones with their name, from the players' link or the QR on the display screen.</p>
        </section>

        <details class="card gh-panel">
          <summary class="gh-title">Edit questions ({{ quiz.questions.length }})</summary>
          <div v-for="(item, index) in quiz.questions" :key="item.id" class="q-edit" :class="{ current: index === quiz.index && quiz.phase !== 'lobby' }">
            <div class="gh-row"><span class="gh-num">{{ index + 1 }}</span><input v-model="item.text" class="input gh-grow" placeholder="Question" aria-label="Question" />
              <select v-model.number="item.seconds" class="input secs" aria-label="Seconds to answer"><option v-for="s in [10, 15, 20, 30, 45]" :key="s" :value="s">{{ s }}s</option></select>
              <button class="gh-icon-btn" aria-label="Remove question" @click="removeQuestion(index)"><Trash2 :size="13" /></button>
            </div>
            <div class="choice-edit">
              <label v-for="(choice, choiceIndex) in item.choices" :key="choiceIndex" class="choice-input" :style="{ '--c': COLORS[choiceIndex] }">
                <input v-model.number="item.correct" type="radio" :value="choiceIndex" :name="`correct-${item.id}`" :aria-label="`Choice ${choiceIndex + 1} is correct`" />
                <input v-model="item.choices[choiceIndex]" class="input" :placeholder="`Choice ${choiceIndex + 1}`" />
              </label>
            </div>
          </div>
          <button class="btn btn-sm" @click="addQuestion"><Plus :size="13" />Add question</button>
          <p class="gh-tiny">Tick the circle beside the right answer.</p>
        </details>
      </div>
      <aside class="gh-side"><LivePanel v-if="host" :host="host" players /></aside>
    </div>
  </div>
</template>

<style scoped>
.q { margin: 0; font-size: 22px; font-weight: 700; }
.choices { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.choice { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; border-radius: 12px; background: var(--c); color: #fff; font-weight: 700; opacity: 0.9; }
.choice.correct { box-shadow: 0 0 0 3px #fff; opacity: 1; }
.q-edit { display: flex; flex-direction: column; gap: 6px; padding: 10px; border-radius: 10px; border: 1px solid var(--line); }
.q-edit.current { border-color: var(--accent); }
.secs { width: 76px; flex: none; }
.choice-edit { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.choice-input { display: flex; align-items: center; gap: 6px; padding-left: 6px; border-left: 4px solid var(--c); }
.choice-input input[type='radio'] { accent-color: var(--c); width: 16px; height: 16px; }
summary { cursor: pointer; }
</style>
