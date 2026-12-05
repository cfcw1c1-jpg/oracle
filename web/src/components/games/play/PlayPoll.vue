<script setup>
import { Check, X } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';

// Live Poll on a phone: pick a choice, or send up to three short answers.
const props = defineProps({ state: Object, player: Object, send: Function, bus: Object });
const emit = defineEmits(['player']);

const roundKey = computed(() => `${props.state.round}:${props.state.kind}`);
const mine = ref(props.player.poll?.round === roundKey.value ? props.player.poll : { round: roundKey.value, choice: null, words: [] });
watch(roundKey, (key) => { mine.value = { round: key, choice: null, words: [] }; });
watch(mine, (value) => emit('player', { poll: value }), { deep: true });

function vote(index) {
  if (!props.state.open) return;
  mine.value.choice = index;
  props.send({ type: 'vote', choice: index, round: props.state.round });
  navigator.vibrate?.(30);
}
const draft = ref('');
function addWord() {
  const text = draft.value.trim();
  if (!text || mine.value.words.length >= 3 || !props.state.open) return;
  mine.value.words = [...mine.value.words, text.slice(0, 30)];
  draft.value = '';
  props.send({ type: 'words', words: mine.value.words, round: props.state.round });
}
function removeWord(index) {
  mine.value.words = mine.value.words.filter((_, i) => i !== index);
  props.send({ type: 'words', words: mine.value.words, round: props.state.round });
}
</script>

<template>
  <div class="poll">
    <div class="card head">
      <h1>{{ state.question }}</h1>
      <p class="muted small">{{ state.open ? (state.kind === 'choice' ? 'Tap your answer. You can change it.' : 'Send up to 3 short answers.') : 'Answers are closed right now.' }}</p>
    </div>
    <div v-if="state.kind === 'choice'" class="choices">
      <button v-for="(option, index) in state.options" :key="index" class="choice" :class="{ on: mine.choice === index }" :disabled="!state.open" @click="vote(index)">
        <span>{{ option }}</span><Check v-if="mine.choice === index" :size="18" />
      </button>
    </div>
    <div v-else class="card words">
      <div class="add">
        <input v-model="draft" class="input" maxlength="30" placeholder="Type a word or short phrase" :disabled="!state.open || mine.words.length >= 3" @keydown.enter="addWord" />
        <button class="btn btn-primary" :disabled="!draft.trim() || !state.open || mine.words.length >= 3" @click="addWord">Send</button>
      </div>
      <ul v-if="mine.words.length" class="sent">
        <li v-for="(word, index) in mine.words" :key="index"><Check :size="14" />{{ word }}<button class="remove" :aria-label="`Remove ${word}`" :disabled="!state.open" @click="removeWord(index)"><X :size="14" /></button></li>
      </ul>
      <p class="muted small">{{ 3 - mine.words.length }} left</p>
    </div>
  </div>
</template>

<style scoped>
.poll { display: flex; flex-direction: column; gap: 12px; }
.head { padding: 16px; }
.head h1 { margin: 0; font-size: 20px; }
.head p { margin: 6px 0 0; }
.choices { display: flex; flex-direction: column; gap: 8px; }
.choice { display: flex; justify-content: space-between; align-items: center; padding: 16px; border-radius: 14px; border: 2px solid var(--line); background: var(--surface); color: var(--ink); font: inherit; font-size: 16px; font-weight: 700; text-align: left; cursor: pointer; }
.choice.on { border-color: var(--primary); background: var(--accent-soft); }
.choice:disabled { opacity: 0.6; cursor: default; }
.words { padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.add { display: flex; gap: 8px; }
.add .input { flex: 1; min-width: 0; }
.sent { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.sent li { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 10px; background: var(--success-soft); color: var(--success); font-weight: 600; }
.remove { margin-left: auto; border: 0; background: transparent; color: inherit; cursor: pointer; display: grid; place-items: center; }
</style>
