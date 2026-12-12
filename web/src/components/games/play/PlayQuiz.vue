<script setup>
import { Check, X } from 'lucide-vue-next';
import { computed, onBeforeUnmount, ref, watch } from 'vue';

// Live Quiz on a phone: join with a name, tap an answer, see the result.
const props = defineProps({ state: Object, player: Object, send: Function, bus: Object });
const emit = defineEmits(['player']);
const COLORS = ['#e11d48', '#2563eb', '#f59e0b', '#16a34a'];
const SHAPES = ['▲', '◆', '●', '■'];

const name = ref(props.player.quizName ?? '');
const joined = ref(Boolean(props.player.quizName));
const joining = ref(false);
const error = ref('');
const picked = ref(null); // { questionId, choice }
const result = ref(null);

function join() {
  if (!name.value.trim()) return;
  joining.value = true;
  error.value = '';
  props.send({ type: 'join', name: name.value.trim() });
}
const off = props.bus.on((message) => {
  if (message.type === 'joined') {
    joining.value = false;
    if (!message.ok) { error.value = message.message; return; }
    joined.value = true;
    emit('player', { quizName: message.name });
  } else if (message.type === 'results') {
    const mine = message.results?.[props.player.id];
    if (!mine || message.questionId !== props.state.questionId) return;
    result.value = mine;
    navigator.vibrate?.(mine.correct ? [60, 40, 60] : 200);
  }
});
onBeforeUnmount(off);
if (joined.value) props.send({ type: 'join', name: name.value.trim() });

watch(() => props.state.questionId, () => { picked.value = null; result.value = null; });
const myPick = computed(() => (picked.value?.questionId === props.state.questionId ? picked.value.choice : null));
function answer(choice) {
  if (myPick.value !== null) return;
  picked.value = { questionId: props.state.questionId, choice };
  props.send({ type: 'answer', questionId: props.state.questionId, choice });
  navigator.vibrate?.(30);
}
</script>

<template>
  <div class="quiz">
    <div v-if="!joined" class="card form">
      <h1>Live Quiz</h1>
      <label class="field"><span class="field-label">Your name</span><input v-model="name" class="input" maxlength="30" placeholder="Name shown on the leaderboard" @keydown.enter="join" /></label>
      <button class="btn btn-primary btn-block" :disabled="joining || !name.trim()" @click="join">{{ joining ? 'Joining…' : 'Join' }}</button>
      <p v-if="error" class="text-danger small">{{ error }}</p>
    </div>
    <template v-else>
      <p class="muted small center">Playing as <strong>{{ name }}</strong><template v-if="result"> · {{ result.total }} points</template></p>
      <div v-if="state.phase === 'lobby'" class="card big"><h2>You're in!</h2><p class="muted">Look at the screen. The quiz starts soon.</p></div>
      <template v-else-if="state.phase === 'question' && state.question">
        <p class="q">{{ state.question.text }}</p>
        <div v-if="myPick === null" class="answers">
          <button v-for="(choice, index) in state.question.choices" :key="index" class="answer" :style="{ '--c': COLORS[index] }" @click="answer(index)"><span>{{ SHAPES[index] }}</span>{{ choice }}</button>
        </div>
        <div v-else class="card big locked" :style="{ '--c': COLORS[myPick] }"><h2>Answer locked</h2><p>{{ SHAPES[myPick] }} {{ state.question.choices[myPick] }}</p><p class="muted">Wait for the others…</p></div>
      </template>
      <div v-else-if="state.phase === 'result'" class="card big" :class="result?.correct ? 'right' : 'wrong'">
        <component :is="result?.correct ? Check : X" :size="56" />
        <h2>{{ !result ? 'Time is up' : !result.answered ? 'No answer' : result.correct ? 'Correct!' : 'Not quite' }}</h2>
        <p v-if="result?.correct">+{{ result.points }} points</p>
        <p v-if="result?.rank" class="muted">You are #{{ result.rank }} of {{ result.of }}</p>
      </div>
      <div v-else-if="state.phase === 'leaderboard'" class="card big"><h2>Leaderboard</h2><p class="muted">{{ result?.rank ? `You are #${result.rank} with ${result.total} points.` : 'See the screen.' }}</p></div>
      <div v-else-if="state.phase === 'final'" class="card big"><h2>Thanks for playing!</h2><p>{{ result?.rank ? `You finished #${result.rank} with ${result.total} points.` : 'See the final results on the screen.' }}</p></div>
    </template>
  </div>
</template>

<style scoped>
.quiz { display: flex; flex-direction: column; gap: 12px; }
.form { padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.form h1 { margin: 0; font-size: 22px; }
.center { text-align: center; margin: 0; }
.big { padding: 28px 18px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 6px; }
.big h2 { margin: 0; font-size: 26px; }
.big p { margin: 0; }
.right { background: var(--success-soft); color: var(--success); }
.wrong { background: var(--danger-soft); color: var(--danger); }
.locked { border: 3px solid var(--c); }
.q { margin: 0; font-size: 18px; font-weight: 700; text-align: center; }
.answers { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.answer { min-height: 120px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 12px; border: 0; border-radius: 16px; background: var(--c); color: #fff; font: inherit; font-size: 17px; font-weight: 800; cursor: pointer; box-shadow: 0 6px 14px rgba(0,0,0,0.18); }
.answer span { font-size: 28px; }
.answer:active { transform: scale(0.96); }
</style>
