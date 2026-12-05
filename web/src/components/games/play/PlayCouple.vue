<script setup>
import { Check, Heart } from 'lucide-vue-next';
import { computed, onBeforeUnmount, ref, watch } from 'vue';

// Couple's Quiz on a phone: join with the couple's name and role, then answer
// each question; after the reveal, see both answers.
const props = defineProps({ state: Object, player: Object, send: Function, bus: Object });
const emit = defineEmits(['player']);

const coupleName = ref(props.player.couple?.name ?? '');
const role = ref(props.player.couple?.role ?? 'husband');
const joined = ref(props.player.couple ?? null);
const joining = ref(false);
const error = ref('');

function join() {
  if (!coupleName.value.trim()) return;
  joining.value = true;
  error.value = '';
  props.send({ type: 'join', couple: coupleName.value.trim(), role: role.value });
}
const off = props.bus.on((message) => {
  if (message.type !== 'joined') return;
  joining.value = false;
  if (!message.ok) {
    error.value = message.message;
    return;
  }
  joined.value = { key: message.couple, name: message.name, role: message.role };
  emit('player', { couple: joined.value });
});
onBeforeUnmount(off);
// After a refresh, tell the host this phone is back.
if (joined.value) props.send({ type: 'join', couple: joined.value.name, role: joined.value.role });

const mine = computed(() => (props.state.couples ?? []).find((couple) => couple.key === joined.value?.key) ?? null);
const answer = ref('');
const sentFor = ref(null);
watch(() => props.state.questionId, () => { answer.value = ''; sentFor.value = null; });
function submit() {
  if (!answer.value.trim()) return;
  props.send({ type: 'answer', questionId: props.state.questionId, text: answer.value.trim() });
  sentFor.value = props.state.questionId;
  navigator.vibrate?.(40);
}
const roleLabel = computed(() => (joined.value?.role === 'wife' ? 'Wife' : 'Husband'));
</script>

<template>
  <div class="couple">
    <div class="card head"><Heart :size="22" class="heart" /><div><h1>Couple's Quiz</h1><p class="muted small">Answer about your spouse. Don't peek at each other's phone!</p></div></div>

    <div v-if="!joined" class="card form">
      <label class="field"><span class="field-label">Your couple's name</span><input v-model="coupleName" class="input" placeholder="e.g. Juan & Maria" maxlength="50" @keydown.enter="join" /></label>
      <p class="muted small">Use the same couple name as your spouse.</p>
      <div class="roles">
        <button :class="{ on: role === 'husband' }" @click="role = 'husband'">Husband</button>
        <button :class="{ on: role === 'wife' }" @click="role = 'wife'">Wife</button>
      </div>
      <button class="btn btn-primary btn-block" :disabled="joining || !coupleName.trim()" @click="join">{{ joining ? 'Joining…' : 'Join' }}</button>
      <p v-if="error" class="text-danger small">{{ error }}</p>
    </div>

    <template v-else>
      <p class="muted small center">{{ joined.name }} · {{ roleLabel }}<template v-if="mine"> · {{ mine.score }} point{{ mine.score === 1 ? '' : 's' }}</template></p>
      <div v-if="state.phase === 'lobby'" class="card wait"><h2>You're in!</h2><p class="muted">{{ mine && mine.joined.husband && mine.joined.wife ? 'Both of you have joined.' : 'Waiting for your spouse to join…' }} The quiz starts soon.</p></div>
      <div v-else-if="state.phase === 'answering'" class="card ask">
        <h2>{{ state.question }}</h2>
        <textarea v-model="answer" class="input" rows="3" maxlength="140" placeholder="Your answer" />
        <button class="btn btn-primary btn-block" :disabled="!answer.trim()" @click="submit">{{ sentFor === state.questionId ? 'Update answer' : 'Send answer' }}</button>
        <p v-if="sentFor === state.questionId" class="sent"><Check :size="14" />Sent. You can change it until the reveal.</p>
      </div>
      <div v-else-if="state.phase === 'reveal' && mine" class="card reveal" :class="{ match: mine.match }">
        <h2>{{ state.question }}</h2>
        <div class="ans"><small>Husband</small>{{ mine.answers?.husband || '—' }}</div>
        <div class="ans"><small>Wife</small>{{ mine.answers?.wife || '—' }}</div>
        <p class="verdict">{{ mine.match ? 'Match! +1 point' : 'Watch the screen for the result' }}</p>
      </div>
      <div v-else-if="state.phase === 'final'" class="card wait"><h2>Thanks for playing!</h2><p class="muted">Your score: {{ mine?.score ?? 0 }}. See the final scores on the screen.</p></div>
    </template>
  </div>
</template>

<style scoped>
.couple { display: flex; flex-direction: column; gap: 12px; }
.head { display: flex; align-items: center; gap: 12px; padding: 14px 16px; }
.head h1 { margin: 0; font-size: 20px; }
.head p { margin: 2px 0 0; }
.heart { color: #e11d48; flex: none; }
.form, .ask, .wait, .reveal { padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.roles { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.roles button { padding: 14px; border-radius: 12px; border: 2px solid var(--line); background: var(--surface); font: inherit; font-weight: 700; cursor: pointer; color: var(--ink); }
.roles button.on { border-color: #e11d48; background: #ffe4e6; color: #9f1239; }
h2 { margin: 0; font-size: 20px; }
.wait p { margin: 0; }
.sent { display: inline-flex; align-items: center; gap: 6px; margin: 0; color: var(--success); font-size: 13px; }
.ans { padding: 10px 12px; border-radius: 10px; background: var(--surface-soft); font-weight: 600; }
.ans small { display: block; font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
.reveal.match { box-shadow: 0 0 0 3px var(--success); }
.verdict { margin: 0; font-weight: 800; text-align: center; }
.center { text-align: center; margin: 0; }
</style>
