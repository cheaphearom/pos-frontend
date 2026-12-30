<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/**
 * PIN screen on a set-up till: the store's people as big buttons; tap your name, type your 4-digit PIN.
 * Needs a connection (the PIN is checked on the server). 5 wrong PINs lock that person for 5 minutes.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/api/client';
import { forgetTill, tillSetup } from '@/pos/tillSetup';
import { useApp } from '@/stores/app';
import { useAuth } from '@/stores/auth';

const emit = defineEmits<{ email: [message?: string] }>();
const auth = useAuth();
const app = useApp();
const router = useRouter();

interface Person { id: string; fullName: string; role: string; locked: boolean }
const people = ref<Person[]>([]);
const loading = ref(true);
const error = ref('');
const picked = ref<Person | null>(null);
const pin = ref('');
const busy = ref(false);

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
const hue = (n: string) => [...n].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const setup = computed(() => tillSetup.value);

async function load() {
  if (!setup.value) return emit('email');
  loading.value = true;
  error.value = '';
  try {
    const r = await api.post<{ people: Person[] }>('/auth/till', { tillToken: setup.value.token });
    people.value = r.people;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      forgetTill();
      return emit('email', 'This device is no longer set up as a till. Sign in with email, then set it up again.');
    }
    error.value = e instanceof TypeError ? 'No connection: PIN sign-in needs the internet. Try again when it is back.' : e instanceof Error ? e.message : 'Could not load the PIN screen';
  } finally { loading.value = false; }
}

function pick(p: Person) {
  picked.value = p;
  pin.value = '';
  error.value = p.locked ? 'Too many wrong PINs: wait a few minutes or ask a manager to reset your PIN' : '';
}
function back() { picked.value = null; pin.value = ''; error.value = ''; }

function press(d: string) {
  if (busy.value || !picked.value) return;
  if (d === 'del') { pin.value = pin.value.slice(0, -1); return; }
  if (d === 'clr') { pin.value = ''; return; }
  if (pin.value.length >= 4) return;
  pin.value += d;
  error.value = '';
  if (pin.value.length === 4) submit();
}

async function submit() {
  if (!setup.value || !picked.value) return;
  busy.value = true;
  try {
    const storeId = await auth.pinLogin(setup.value.token, picked.value.id, pin.value);
    await app.loadStores();
    if (app.stores.some((s) => s.id === storeId)) app.currentStoreId = storeId;
    router.push('/pos');
  } catch (e) {
    pin.value = '';
    if (e instanceof ApiError && e.status === 401 && /no longer set up/.test(e.message)) {
      forgetTill();
      return emit('email', e.message);
    }
    error.value = e instanceof TypeError ? 'No connection: PIN sign-in needs the internet' : e instanceof Error ? e.message : 'Sign-in failed';
    if (/locked|try again in/.test(error.value) && picked.value) picked.value.locked = true;
  } finally { busy.value = false; }
}

function onKey(e: KeyboardEvent) {
  if (!picked.value) return;
  if (/^\d$/.test(e.key)) press(e.key);
  else if (e.key === 'Backspace') press('del');
  else if (e.key === 'Escape') back();
}
onMounted(() => { load(); window.addEventListener('keydown', onKey); });
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="pin-screen" data-test="pin-screen">
    <div class="head">
      <div class="store"><i class="pi pi-shop" /> <b>{{ setup?.store.code }}</b> {{ setup?.store.name }}</div>
      <div class="till muted small">Till: {{ setup?.name }}</div>
    </div>

    <template v-if="!picked">
      <h1>Who is selling?</h1>
      <p class="muted">Tap your name, then type your PIN.</p>
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <div v-if="loading" class="muted center"><i class="pi pi-spin pi-spinner" /> Loading…</div>
      <div v-else-if="!error && !people.length" class="muted center" data-test="pin-nobody">
        Nobody in this store has a till PIN yet. A manager sets PINs on the Users page.
      </div>
      <div class="people">
        <button v-for="p in people" :key="p.id" type="button" class="person" :class="{ locked: p.locked }" data-test="pin-person" @click="pick(p)">
          <span class="ava" :style="{ background: `hsl(${hue(p.fullName)} 55% 45%)` }">{{ initials(p.fullName) }}</span>
          <span class="nm">{{ p.fullName }}</span>
          <span class="rl small muted">{{ p.role === 'STORE_MANAGER' ? 'Manager' : 'Cashier' }}<i v-if="p.locked" class="pi pi-lock" /></span>
        </button>
      </div>
      <Button v-if="error" label="Try again" icon="pi pi-refresh" severity="secondary" outlined @click="load" />
    </template>

    <template v-else>
      <button type="button" class="back-btn" data-test="pin-back" @click="back"><i class="pi pi-arrow-left" /> Not you?</button>
      <div class="who">
        <span class="ava big" :style="{ background: `hsl(${hue(picked.fullName)} 55% 45%)` }">{{ initials(picked.fullName) }}</span>
        <h1>{{ picked.fullName }}</h1>
      </div>
      <div class="dots" :class="{ shake: !!error && !busy }" aria-label="PIN">
        <span v-for="i in 4" :key="i" class="dot" :class="{ on: pin.length >= i }" />
      </div>
      <div class="msg" :class="{ err: !!error }" role="status" data-test="pin-msg">{{ busy ? 'Checking…' : error || 'Type your 4-digit PIN' }}</div>
      <div class="pad">
        <button v-for="d in ['1','2','3','4','5','6','7','8','9']" :key="d" type="button" class="key" :disabled="busy" :data-test="`pin-key-${d}`" @click="press(d)">{{ d }}</button>
        <button type="button" class="key soft" :disabled="busy" @click="press('clr')">Clear</button>
        <button type="button" class="key" :disabled="busy" data-test="pin-key-0" @click="press('0')">0</button>
        <button type="button" class="key soft" :disabled="busy" aria-label="Delete" @click="press('del')"><i class="pi pi-delete-left" /></button>
      </div>
    </template>

    <a href="#" class="email-link small" data-test="pin-use-email" @click.prevent="emit('email')">Sign in with email instead</a>
  </div>
</template>

<style scoped>
.pin-screen { width: 100%; max-width: 560px; display: flex; flex-direction: column; align-items: center; gap: 14px; text-align: center; }
.head { width: 100%; display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.store { font-size: 15px; }
h1 { margin: 4px 0 0; font-size: 26px; }
.center { padding: 20px; }
.people { width: 100%; display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 12px; max-height: 52vh; overflow: auto; padding: 4px; }
.person { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 14px 8px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); cursor: pointer; font: inherit; color: inherit; transition: transform .08s, box-shadow .15s; }
.person:hover { box-shadow: 0 4px 14px rgba(0,0,0,.08); }
.person:active { transform: scale(.97); }
.person.locked { opacity: .6; }
.person .nm { font-weight: 600; line-height: 1.2; }
.person .rl i { margin-left: 4px; }
.ava { width: 56px; height: 56px; border-radius: 50%; color: #fff; display: grid; place-items: center; font-weight: 700; font-size: 20px; }
.ava.big { width: 72px; height: 72px; font-size: 26px; }
.back-btn { align-self: flex-start; border: 0; background: none; color: var(--p-primary-color); font: inherit; cursor: pointer; padding: 4px 0; }
.who { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.dots { display: flex; gap: 16px; margin: 6px 0 0; }
.dot { width: 18px; height: 18px; border-radius: 50%; border: 2px solid var(--p-primary-color); }
.dot.on { background: var(--p-primary-color); }
.shake { animation: shake .3s; }
@keyframes shake { 25% { transform: translateX(-6px); } 75% { transform: translateX(6px); } }
.msg { min-height: 20px; color: var(--muted, #6b7280); }
.msg.err { color: #dc2626; font-weight: 600; }
.pad { display: grid; grid-template-columns: repeat(3, 88px); gap: 12px; }
.key { height: 72px; border-radius: 16px; border: 1px solid var(--border); background: var(--surface); font: inherit; font-size: 26px; font-weight: 600; color: inherit; cursor: pointer; }
.key:active { transform: scale(.96); background: var(--p-primary-50, #eef2ff); }
.key.soft { font-size: 15px; font-weight: 500; color: var(--muted, #6b7280); }
.email-link { margin-top: 6px; }
</style>
