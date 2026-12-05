<script setup>
import { Check, ChevronRight, Eye, Heart, Plus, RotateCcw, Send, Trash2, UserX } from 'lucide-vue-next';
import { computed, reactive, watch } from 'vue';
import LivePanel from '@/components/games/LivePanel.vue';
import { useGameHost } from '@/composables/useGameHost';
import { confirmAction } from '@/lib/data';
import { loadSaved, normalizeKey, randomId, saveLocal } from '@/lib/gameKit';
import './gameHost.css';

// Couple's Quiz: husband and wife answer the same question on their own
// phones without seeing each other's answer; the display reveals both, and the
// host marks the couples whose answers match.
const SAMPLE_QUESTIONS = [
  'Where did you go on your first date?',
  "What is your spouse's favorite food?",
  'Who said "I love you" first?',
  "What is your spouse's dream vacation spot?",
  'Who is the better cook?',
  "What is your spouse's favorite worship song?",
  'Who usually wakes up first?',
  "What is your spouse's biggest pet peeve?",
  'What did your spouse wear on your wedding day that you remember most?',
  "What is your spouse's favorite way to relax?",
];

const STORE_KEY = 'oracle-couple-quiz:v1';
const saved = loadSaved(STORE_KEY, {});
const quiz = reactive({
  questions: SAMPLE_QUESTIONS.map((text) => ({ id: randomId(), text })),
  index: 0, phase: 'lobby', couples: {}, players: {}, answers: {}, matches: {},
  ...saved,
});
watch(quiz, () => saveLocal(STORE_KEY, quiz), { deep: true });

const question = computed(() => quiz.questions[quiz.index] ?? null);
const couples = computed(() => Object.entries(quiz.couples).map(([key, couple]) => ({ key, ...couple })));
const answersNow = computed(() => quiz.answers[question.value?.id] ?? {});
const matchesNow = computed(() => quiz.matches[question.value?.id] ?? {});
const scoreOf = (key) => Object.values(quiz.matches).filter((perQuestion) => perQuestion[key]).length;
const ranked = computed(() => [...couples.value].map((couple) => ({ ...couple, score: scoreOf(couple.key) })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)));
const answeredCount = computed(() => couples.value.filter((couple) => answersNow.value[couple.key]?.husband && answersNow.value[couple.key]?.wife).length);

// ---------- Flow ----------

function openQuestion() {
  if (!question.value) return;
  quiz.phase = 'answering';
}
function reveal() {
  quiz.phase = 'reveal';
}
function nextQuestion() {
  if (quiz.index < quiz.questions.length - 1) {
    quiz.index += 1;
    quiz.phase = 'answering';
  } else {
    quiz.phase = 'final';
  }
}
function toggleMatch(key) {
  const id = question.value.id;
  quiz.matches[id] = { ...(quiz.matches[id] ?? {}), [key]: !quiz.matches[id]?.[key] };
}
function restart() {
  if (!confirmAction('Start the quiz over?', 'Answers and scores are cleared. Couples stay joined.')) return;
  Object.assign(quiz, { index: 0, phase: 'lobby', answers: {}, matches: {} });
}
function removeCouple(key) {
  delete quiz.couples[key];
  Object.keys(quiz.players).forEach((id) => { if (quiz.players[id].couple === key) delete quiz.players[id]; });
}
function addQuestion() {
  quiz.questions.push({ id: randomId(), text: '' });
}
function removeQuestion(index) {
  quiz.questions.splice(index, 1);
  if (quiz.index >= quiz.questions.length) quiz.index = Math.max(0, quiz.questions.length - 1);
}

// ---------- Phones ----------

const host = useGameHost(() => ({
  game: 'couple',
  title: "Couple's Quiz",
  subtitle: question.value && quiz.phase !== 'lobby' && quiz.phase !== 'final' ? `Question ${quiz.index + 1} of ${quiz.questions.length}` : '',
  phase: quiz.phase,
  questionId: question.value?.id ?? null,
  question: question.value?.text ?? '',
  couples: ranked.value.map((couple) => ({
    key: couple.key,
    name: couple.name,
    score: couple.score,
    joined: { husband: Boolean(couple.husband), wife: Boolean(couple.wife) },
    answered: { husband: Boolean(answersNow.value[couple.key]?.husband), wife: Boolean(answersNow.value[couple.key]?.wife) },
    answers: quiz.phase === 'reveal' ? { husband: answersNow.value[couple.key]?.husband ?? '', wife: answersNow.value[couple.key]?.wife ?? '' } : null,
    match: quiz.phase === 'reveal' ? Boolean(matchesNow.value[couple.key]) : false,
  })),
}));
watch(quiz, () => host?.publish(), { deep: true });

host?.on('join', (message) => {
  const name = String(message.couple ?? '').trim().slice(0, 50);
  const role = message.role === 'wife' ? 'wife' : 'husband';
  const key = normalizeKey(name);
  if (!key) {
    host.reply(message.from, { type: 'joined', ok: false, message: "Enter your couple's name." });
    return;
  }
  const couple = quiz.couples[key] ?? { name, husband: null, wife: null };
  if (couple[role] && couple[role] !== message.from && quiz.players[couple[role]]) {
    // Someone else already joined in this role: the newest phone takes over.
    delete quiz.players[couple[role]];
  }
  couple[role] = message.from;
  quiz.couples[key] = couple;
  quiz.players[message.from] = { couple: key, role };
  host.reply(message.from, { type: 'joined', ok: true, couple: key, name: couple.name, role });
});
host?.on('answer', (message) => {
  const player = quiz.players[message.from];
  if (!player || quiz.phase !== 'answering' || message.questionId !== question.value?.id) return;
  const id = question.value.id;
  const text = String(message.text ?? '').trim().slice(0, 140);
  quiz.answers[id] = { ...(quiz.answers[id] ?? {}), [player.couple]: { ...(quiz.answers[id]?.[player.couple] ?? {}), [player.role]: text } };
});
</script>

<template>
  <div class="gh">
    <div class="gh-layout">
      <div class="gh-main">
        <section class="gh-hero">
          <div class="gh-panel-head">
            <h3 class="gh-big-title"><Heart :size="18" /> Couple's Quiz · {{ quiz.phase === 'lobby' ? 'Waiting for couples' : quiz.phase === 'final' ? 'Final scores' : `Question ${quiz.index + 1} of ${quiz.questions.length}` }}</h3>
            <span class="muted-light">{{ couples.length }} couple{{ couples.length === 1 ? '' : 's' }} joined</span>
          </div>
          <p v-if="question && quiz.phase !== 'lobby' && quiz.phase !== 'final'" class="q">{{ question.text }}</p>
          <div class="gh-row">
            <button v-if="quiz.phase === 'lobby'" class="btn btn-primary" :disabled="!question" @click="openQuestion"><Send :size="14" />Start with question 1</button>
            <button v-if="quiz.phase === 'answering'" class="btn btn-primary" @click="reveal"><Eye :size="14" />Reveal answers ({{ answeredCount }}/{{ couples.length }} couples done)</button>
            <button v-if="quiz.phase === 'reveal'" class="btn btn-primary" @click="nextQuestion"><ChevronRight :size="14" />{{ quiz.index < quiz.questions.length - 1 ? 'Next question' : 'Show final scores' }}</button>
            <button class="btn" @click="restart"><RotateCcw :size="14" />Start over</button>
          </div>
          <p v-if="quiz.phase === 'reveal'" class="muted-light">Tick the couples whose answers match; each match is a point.</p>
        </section>

        <section class="card gh-panel">
          <h3 class="gh-title">Couples</h3>
          <ul v-if="ranked.length" class="gh-list tall">
            <li v-for="couple in ranked" :key="couple.key" class="couple-row">
              <span class="gh-grow">
                <strong>{{ couple.name }}</strong>
                <small class="who"><span :class="{ on: couple.husband }">Husband</span> · <span :class="{ on: couple.wife }">Wife</span></small>
                <span v-if="quiz.phase === 'reveal'" class="answers">
                  <span><small>H:</small> {{ answersNow[couple.key]?.husband || '—' }}</span>
                  <span><small>W:</small> {{ answersNow[couple.key]?.wife || '—' }}</span>
                </span>
                <span v-else-if="quiz.phase === 'answering'" class="answers status">
                  <span :class="{ done: answersNow[couple.key]?.husband }">Husband {{ answersNow[couple.key]?.husband ? 'answered' : '…' }}</span>
                  <span :class="{ done: answersNow[couple.key]?.wife }">Wife {{ answersNow[couple.key]?.wife ? 'answered' : '…' }}</span>
                </span>
              </span>
              <button v-if="quiz.phase === 'reveal'" class="match" :class="{ on: matchesNow[couple.key] }" :aria-pressed="Boolean(matchesNow[couple.key])" @click="toggleMatch(couple.key)"><Check :size="14" />Match</button>
              <span class="score">{{ couple.score }}</span>
              <button class="gh-icon-btn" title="Remove couple" aria-label="Remove couple" @click="removeCouple(couple.key)"><UserX :size="13" /></button>
            </li>
          </ul>
          <p v-else class="gh-tiny">Couples join on their phones from the players' link or the QR on the display screen: one phone each, with the same couple name.</p>
        </section>
      </div>

      <aside class="gh-side">
        <LivePanel v-if="host" :host="host" players />
        <section class="card gh-panel">
          <div class="gh-panel-head">
            <h3 class="gh-title">Questions</h3>
            <button class="btn btn-sm" @click="addQuestion"><Plus :size="13" />Add</button>
          </div>
          <ol class="questions">
            <li v-for="(item, index) in quiz.questions" :key="item.id" :class="{ current: index === quiz.index && quiz.phase !== 'lobby' }">
              <span class="gh-num">{{ index + 1 }}</span>
              <textarea v-model="item.text" class="input" rows="2" aria-label="Question" />
              <button class="gh-icon-btn" aria-label="Remove question" @click="removeQuestion(index)"><Trash2 :size="13" /></button>
            </li>
          </ol>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.q { margin: 0; font-size: 22px; font-weight: 700; }
.tall { max-height: 520px; }
.couple-row { align-items: flex-start !important; }
.couple-row strong { font-size: 14px; }
.who { display: block; font-size: 11px; color: var(--muted); }
.who .on { color: var(--success); font-weight: 700; }
.answers { display: flex; flex-direction: column; gap: 2px; margin-top: 4px; font-size: 13px; }
.answers small { color: var(--muted); font-weight: 700; }
.answers.status span { color: var(--muted); font-size: 12px; }
.answers.status .done { color: var(--success); }
.match { display: inline-flex; align-items: center; gap: 4px; padding: 5px 10px; border-radius: 999px; border: 1px solid var(--line); background: var(--surface); color: var(--ink-2); font: inherit; font-size: 12px; cursor: pointer; }
.match.on { background: var(--success); border-color: var(--success); color: #fff; }
.score { min-width: 28px; text-align: center; font-weight: 800; font-size: 16px; color: var(--accent); }
.questions { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 480px; overflow-y: auto; }
.questions li { display: flex; align-items: flex-start; gap: 6px; padding: 4px; border-radius: 8px; }
.questions li.current { background: var(--warning-soft); }
.questions textarea { flex: 1; resize: vertical; font-size: 12.5px; }
</style>
