<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/**
 * Customer-facing screen. Opened from the POS ("Customer display") on a second monitor.
 * It only listens to the POS window (BroadcastChannel), so it needs no login and works offline.
 */
import QRCode from 'qrcode';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { describePromotion, isPromoActive, type PromoRule } from '@shared/promotions';
import { displayChannel, slidesKey, type DisplaySlide, type DisplayState } from '@/pos/display';
import { qty } from '@/utils/format';
import { formatKhr, usdToKhrUp } from '@shared/cash';
import { useDark } from '@/composables/useDark';

const route = useRoute();
/** Follows the POS's dark mode switch (same computer), even while open */
const dark = useDark();
const storeId = String(route.query.store ?? '');
const channel = displayChannel(storeId);
const state = ref<DisplayState | null>(null);
const connected = ref(false);

const readJson = <T,>(k: string, d: T): T => {
  try { return JSON.parse(localStorage.getItem(k) ?? '') ?? d; } catch { return d; }
};
const savedStore = readJson<any[]>('pos.stores', []).find((s) => s.id === storeId);
const storeName = computed(() => state.value?.store.name || savedStore?.name || '');
const currency = computed(() => state.value?.store.currency || savedStore?.currency || 'USD');
const money = (v: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.value }).format(v || 0);

// ── Promotions for the welcome screen (saved by the POS, works offline)
const promoData = ref(readJson<{ timeZone: string; promotions: PromoRule[] }>(`pos.promos:${storeId}`, { timeZone: 'UTC', promotions: [] }));
const now = ref(new Date());
const runningPromos = computed(() => promoData.value.promotions.filter((p) => isPromoActive(p, storeId, now.value, promoData.value.timeZone)));
const promoIndex = ref(0);
const currentPromo = computed(() => runningPromos.value[promoIndex.value % Math.max(1, runningPromos.value.length)]);
// ── Pictures uploaded in the admin (saved by the POS, works offline once the browser has them)
const slideData = ref(readJson<DisplaySlide[]>(slidesKey(storeId), []));
const brokenSlides = ref(new Set<string>());
const slides = computed(() => slideData.value.filter((x) => (!x.endsAt || new Date(x.endsAt) > now.value) && !brokenSlides.value.has(x.id)));
const slideIndex = ref(0);
const currentSlide = computed(() => slides.value[slideIndex.value % Math.max(1, slides.value.length)]);
/** A picture that cannot load (e.g. offline and never shown before) is skipped. */
function slideFailed(id: string) {
  brokenSlides.value = new Set([...brokenSlides.value, id]);
}
function onStorage(e: StorageEvent) {
  if (e.key === `pos.promos:${storeId}`) promoData.value = readJson(e.key, promoData.value);
  if (e.key === slidesKey(storeId)) { slideData.value = readJson(e.key, slideData.value); brokenSlides.value = new Set(); }
}

// ── Messages from the POS
// Standby: the POS turned the display off but the browser would not let this window close itself
// (e.g. it was opened by hand or in kiosk mode). The screen goes dark until the POS turns it on again.
const standby = ref(false);
channel.onMessage((msg) => {
  if (msg.type === 'state') {
    state.value = msg.state;
    connected.value = true;
  } else if (msg.type === 'close') turnOff();
  else if (msg.type === 'wake') turnOn();
  else if (msg.type === 'hello' && !standby.value) channel.send({ type: 'hello' });
});
function turnOff() {
  if (standby.value) return;
  standby.value = true;
  clearInterval(heartbeat);
  bye();
  window.close(); // works when the POS opened this window
  if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
}
function turnOn() {
  if (!standby.value) return;
  standby.value = false;
  startHeartbeat();
  channel.send({ type: 'hello' });
}
function startHeartbeat() {
  clearInterval(heartbeat);
  heartbeat = setInterval(() => channel.send({ type: 'ping' }), 4000); // lets the POS know this screen is still open
}

const mode = computed(() => state.value?.mode ?? 'idle');
const lines = computed(() => state.value?.lines ?? []);
/** "$7 + ៛900" when change is given in two currencies */
function changeText(change: number, usd?: number, khr?: number) {
  if (!khr) return money(usd ?? change);
  return [usd ? money(usd) : '', formatKhr(khr)].filter(Boolean).join(' + ');
}
const t = computed(() => state.value?.totals);
const saved = computed(() => (t.value?.discount ?? 0) + (t.value?.points ?? 0));
/** Older POS windows send only the total discount */
const otherDiscount = computed(() => {
  const x = t.value; if (!x) return 0;
  if (x.promotions === undefined) return Math.max(0, x.discount - (state.value?.coupon?.amount ?? 0));
  return Math.round(((x.lineDiscounts ?? 0) + (x.saleDiscount ?? 0)) * 100) / 100;
});
const pay = computed(() => (mode.value === 'pay' ? state.value?.payment ?? null : null));

// Keep the newest item visible
const listEl = ref<HTMLElement | null>(null);
watch(() => lines.value.length, () => nextTick(() => listEl.value?.scrollTo({ top: listEl.value.scrollHeight, behavior: 'smooth' })));

// ── KHQR image
const khqr = computed(() => state.value?.payment?.khqr ?? null);
const khqrImg = ref('');
watch(() => khqr.value?.qr, async (qr) => {
  khqrImg.value = qr ? await QRCode.toDataURL(qr, { width: 420, margin: 1, errorCorrectionLevel: 'M' }) : '';
}, { immediate: true });
const memberLink = computed(() => state.value?.memberLink ?? null);
const memberLinkImg = ref('');
watch(() => memberLink.value?.qr, async (qr) => {
  memberLinkImg.value = qr ? await QRCode.toDataURL(qr, { width: 420, margin: 1, errorCorrectionLevel: 'M' }) : '';
});
const linkSecondsLeft = computed(() => (memberLink.value ? Math.max(0, Math.round((new Date(memberLink.value.expiresAt).getTime() - now.value.getTime()) / 1000)) : 0));
const secondsLeft = computed(() => (khqr.value ? Math.max(0, Math.round((new Date(khqr.value.expiresAt).getTime() - now.value.getTime()) / 1000)) : 0));

// ── Clock, fullscreen, hide cursor
const clockText = computed(() => now.value.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
const dateText = computed(() => now.value.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }));
let tick: ReturnType<typeof setInterval> | undefined;
let rotate: ReturnType<typeof setInterval> | undefined;
let slideTimer: ReturnType<typeof setInterval> | undefined;
let heartbeat: ReturnType<typeof setInterval> | undefined;
const isFullscreen = ref(false);
async function fullscreen() {
  try {
    await document.documentElement.requestFullscreen();
  } catch { /* not allowed */ }
}
const onFs = () => (isFullscreen.value = !!document.fullscreenElement);
function bye() { channel.send({ type: 'bye' }); }

onMounted(() => {
  document.title = 'Customer display';
  channel.send({ type: 'hello' });
  tick = setInterval(() => (now.value = new Date()), 1000);
  rotate = setInterval(() => promoIndex.value++, 6000);
  slideTimer = setInterval(() => slideIndex.value++, 8000);
  startHeartbeat();
  window.addEventListener('storage', onStorage);
  window.addEventListener('pagehide', bye);
  document.addEventListener('fullscreenchange', onFs);
});
onBeforeUnmount(() => {
  bye();
  channel.close();
  clearInterval(tick);
  clearInterval(slideTimer);
  clearInterval(rotate);
  clearInterval(heartbeat);
  window.removeEventListener('storage', onStorage);
  window.removeEventListener('pagehide', bye);
  document.removeEventListener('fullscreenchange', onFs);
});
</script>

<template>
  <div v-if="standby" class="off" data-test="display-off" />
  <div v-else class="cd" :class="['m-' + mode, { night: dark }]">
    <button v-if="!isFullscreen" class="fs" @click="fullscreen"><i class="pi pi-window-maximize" /> Full screen</button>
    <div v-if="!channel.supported" class="warn">This browser cannot connect to the POS. Use Chrome or Edge.</div>

    <!-- Welcome -->
    <section v-if="mode === 'idle'" class="idle">
      <div class="welcome">
        <div class="kh">សូមស្វាគមន៍</div>
        <h1>{{ storeName ? `Welcome to ${storeName}` : 'Welcome' }}</h1>
        <div class="clock">{{ clockText }}</div>
        <div class="date">{{ dateText }}</div>
      </div>
      <div v-if="memberLink && linkSecondsLeft > 0" class="pay-qr idle-link" data-test="cd-brown-qr">
        <div class="scan">Scan with BROWN App</div>
        <div class="khqr-card">
          <div class="khqr-head brown-head">BROWN member</div>
          <img v-if="memberLinkImg" :src="memberLinkImg" alt="BROWN App member QR" />
          <div class="khqr-amount brown-sub">Collect points · use your member deals</div>
        </div>
        <div class="small-muted">Open the BROWN App and scan · {{ Math.floor(linkSecondsLeft / 60) }}:{{ String(linkSecondsLeft % 60).padStart(2, '0') }}</div>
      </div>
      <Transition v-else name="fade" mode="out-in">
        <div v-if="currentPromo" :key="currentPromo.id" class="promo-card">
          <div class="promo-tag"><i class="pi pi-tag" /> Today's deal</div>
          <div class="promo-name">{{ currentPromo.name }}</div>
          <div class="promo-deal">{{ describePromotion(currentPromo) }}</div>
          <div v-if="runningPromos.length > 1" class="dots"><span v-for="(p, i) in runningPromos" :key="p.id" :class="{ on: i === promoIndex % runningPromos.length }" /></div>
        </div>
      </Transition>
      <div class="pay-with">We accept <b>KHQR</b> · cash · cards</div>
      <div v-if="!connected" class="hint">Waiting for the POS…</div>
    </section>

    <!-- Thank you -->
    <section v-else-if="mode === 'done' && state?.done" class="done">
      <div class="check"><i class="pi pi-check" /></div>
      <div class="kh">អរគុណ</div>
      <h1>Thank you!</h1>
      <div v-if="state.done.queueNo" class="order-no"><div>Your order number</div><b>{{ state.done.queueNo }}</b></div>
      <div v-if="state.done.change > 0" class="change">
        <div>Your change</div>
        <b>{{ changeText(state.done.change, state.done.changeUsd, state.done.changeKhr) }}</b>
      </div>
      <div class="done-meta">
        Paid {{ money(state.done.paid) }}<template v-if="state.done.pointsEarned"> · +{{ state.done.pointsEarned }} points</template>
        <div class="small">Receipt {{ state.done.receiptNo }}</div>
      </div>
      <div class="come-again">Please come again</div>
    </section>

    <!-- Cart & payment: items and the summary on the left, pictures / promotions / KHQR on the right -->
    <section v-else class="sale">
      <div class="items">
        <div class="items-head">
          <b>{{ storeName || 'Welcome' }}</b>
          <span v-if="state?.customer" class="member"><i class="pi pi-star-fill" /> {{ state.customer.name }} · {{ state.customer.points }} points</span>
        </div>
        <div ref="listEl" class="list">
          <TransitionGroup name="item">
            <div v-for="(l, i) in lines" :key="i + l.name" class="line" :class="{ last: i === lines.length - 1 }">
              <div class="ln-main">
                <div class="ln-name">{{ l.name }}</div>
                <div v-if="l.options" class="ln-opts">{{ l.options }}</div>
                <div class="ln-sub"><b>{{ qty(l.quantity) }}</b> {{ l.unit }} × {{ money(l.price) }}</div>
                <div v-if="l.promo" class="ln-promo"><i class="pi pi-tag" /> {{ l.promo }}</div>
              </div>
              <div class="ln-total">{{ money(l.total) }}</div>
            </div>
          </TransitionGroup>
        </div>

        <div class="summary">
          <div class="rows">
            <div class="r"><span>Subtotal <span class="sub">({{ qty(t?.items) }} item{{ t?.items === 1 ? '' : 's' }})</span></span><span>{{ money(t?.subtotal ?? 0) }}</span></div>
            <div v-if="t?.promotions" class="r save"><span><i class="pi pi-tag" /> Promotions</span><span>−{{ money(t.promotions) }}</span></div>
            <div v-if="otherDiscount" class="r save"><span><i class="pi pi-percentage" /> Discount</span><span>−{{ money(otherDiscount) }}</span></div>
            <div v-if="state?.coupon" class="r save"><span><i class="pi pi-ticket" /> Coupon <b class="code">{{ state.coupon.code }}</b> <span class="sub">{{ state.coupon.name }}</span></span><span>−{{ money(state.coupon.amount) }}</span></div>
            <div v-if="t?.points" class="r save"><span><i class="pi pi-star" /> Points</span><span>−{{ money(t.points) }}</span></div>
            <div class="r"><span>{{ state?.store.taxPercent ? `Tax ${state.store.taxPercent}%` : 'Tax' }}</span><span>{{ money(t?.tax ?? 0) }}</span></div>
          </div>
          <div class="total"><span>Total</span><b>{{ money(t?.total ?? 0) }}</b></div>
          <div v-if="state?.store.khrRate && t?.total" class="khr-total"><span>in riel ({{ state.store.khrRate.toLocaleString() }})</span><b>{{ formatKhr(usdToKhrUp(t.total, state.store.khrRate)) }}</b></div>
          <div v-if="state?.voucher && !pay?.lines?.length" class="r gift"><span><i class="pi pi-gift" /> Gift voucher <b class="code">{{ state.voucher.code }}</b></span><span>{{ money(state.voucher.balance) }} to spend</span></div>
          <div v-if="pay" class="paying">
            <div v-for="(x, i) in pay.lines ?? []" :key="i" class="r"><span>{{ x.label }}</span><span>−{{ money(x.amount) }}</span></div>
            <div v-if="!pay.lines?.length && pay.paid" class="r"><span>Paid</span><span>{{ money(pay.paid) }}</span></div>
            <div v-if="pay.remaining > 0" class="r big"><span>Still to pay</span><span>{{ money(pay.remaining) }}</span></div>
            <div v-if="pay.change > 0" class="r big change"><span>Your change</span><span>{{ changeText(pay.change, pay.changeUsd, pay.changeKhr) }}</span></div>
          </div>
          <div v-if="saved > 0" class="saved"><i class="pi pi-tag" /><span>You save <b>{{ money(saved) }}</b> today</span></div>
        </div>
      </div>

      <aside class="media">
        <!-- KHQR while paying: the customer scans it -->
        <div v-if="mode === 'pay' && khqr && khqr.status !== 'PAID'" class="pay-qr">
          <div class="scan">Scan to pay</div>
          <div class="khqr-card">
            <div class="khqr-head">KHQR</div>
            <img v-if="khqrImg" :src="khqrImg" alt="KHQR payment code" />
            <div class="khqr-amount">{{ money(khqr.amount) }}</div>
          </div>
          <div class="small-muted">Use any Cambodian banking app · {{ Math.floor(secondsLeft / 60) }}:{{ String(secondsLeft % 60).padStart(2, '0') }}</div>
        </div>
        <!-- BROWN App member QR: the customer scans it in the BROWN app -->
        <div v-else-if="memberLink && linkSecondsLeft > 0" class="pay-qr" data-test="cd-brown-qr">
          <div class="scan">Scan with BROWN App</div>
          <div class="khqr-card">
            <div class="khqr-head brown-head">BROWN member</div>
            <img v-if="memberLinkImg" :src="memberLinkImg" alt="BROWN App member QR" />
            <div class="khqr-amount brown-sub">Collect points · use your member deals</div>
          </div>
          <div class="small-muted">Open the BROWN App and scan · {{ Math.floor(linkSecondsLeft / 60) }}:{{ String(linkSecondsLeft % 60).padStart(2, '0') }}</div>
        </div>
        <!-- Pictures uploaded in the admin (Customer display page) -->
        <div v-else-if="currentSlide" class="slides">
          <Transition name="slide" mode="out-in">
            <div :key="currentSlide.id" class="slide">
              <img class="bg" :src="currentSlide.imageUrl" alt="" aria-hidden="true" />
              <img class="pic" :src="currentSlide.imageUrl" :alt="currentSlide.title" @error="slideFailed(currentSlide.id)" />
            </div>
          </Transition>
          <div v-if="slides.length > 1" class="dots on-pic"><span v-for="(x, i) in slides" :key="x.id" :class="{ on: i === slideIndex % slides.length }" /></div>
        </div>
        <!-- No pictures: today's promotions -->
        <div v-else-if="currentPromo" class="media-promo">
          <Transition name="fade" mode="out-in">
            <div :key="currentPromo.id" class="promo-card tall">
              <div class="promo-tag"><i class="pi pi-tag" /> Today's deal</div>
              <div class="promo-name">{{ currentPromo.name }}</div>
              <div class="promo-deal">{{ describePromotion(currentPromo) }}</div>
              <div v-if="runningPromos.length > 1" class="dots"><span v-for="(p, i) in runningPromos" :key="p.id" :class="{ on: i === promoIndex % runningPromos.length }" /></div>
            </div>
          </Transition>
        </div>
        <!-- Nothing to show: a welcome card -->
        <div v-else class="media-welcome">
          <div class="kh">សូមស្វាគមន៍</div>
          <h2>{{ storeName ? `Welcome to ${storeName}` : 'Welcome' }}</h2>
          <div class="pay-with">We accept <b>KHQR</b> · cash · cards</div>
        </div>
      </aside>
    </section>
  </div>
</template>

<style scoped>
.cd {
  /* Light café: cream background, white cards, espresso text, coffee and caramel accents */
  --bg: #f4f6fb; --panel: #ffffff; --text: #0f172a; --muted: #64748b; --accent: #1e3a8a; --caramel: #3b82f6;
  --save: #2f7d32; --line: #e2e8f0; --shadow: 0 2px 6px rgba(15, 23, 42, .06), 0 12px 32px rgba(15, 23, 42, .08);
  --top: #f8fafc; --hl: #dbeafe; --badge: #1d4ed8; --side-shadow: -8px 0 30px rgba(15, 23, 42, .05);
  height: 100vh; overflow: hidden; background: linear-gradient(180deg, var(--top) 0%, var(--bg) 100%); color: var(--text);
  font-size: clamp(16px, 1.6vw, 26px); position: relative; user-select: none;
}
.off { position: fixed; inset: 0; background: #000; cursor: none; }
.fs { position: absolute; top: 14px; right: 14px; z-index: 5; background: var(--panel); color: var(--muted); border: 1px solid var(--line); border-radius: 8px; padding: 8px 12px; font: inherit; font-size: 14px; cursor: pointer; opacity: .35; }
.fs:hover { opacity: 1; }
/* Night: deep espresso, warm caramel accents (when the POS is in dark mode) */
.cd.night {
  --bg: #0b1120; --panel: #111827; --text: #e5e7eb; --muted: #9ca3af; --accent: #60a5fa; --caramel: #60a5fa;
  --save: #6cc070; --line: #1f2a44; --shadow: 0 14px 40px rgba(0, 0, 0, .45);
  --top: #0f172a; --hl: rgba(227, 173, 114, .14); --badge: #93c5fd; --side-shadow: none;
}
.cd.night .khqr-card { border-color: transparent; }
.cd.night .check { color: #0b1120; }
.warn { position: absolute; top: 0; inset-inline: 0; background: #c0392b; color: #fff; padding: 10px; text-align: center; font-size: 16px; }
.kh { font-size: 1.6em; color: var(--accent); font-weight: 700; font-family: 'Khmer UI', 'Noto Sans Khmer', 'Leelawadee UI', 'Khmer OS', 'Kantumruy Pro', sans-serif; }
h1 { margin: .1em 0; font-size: 2.6em; line-height: 1.1; color: var(--text); }

/* idle */
.idle { height: 100%; display: grid; grid-template-rows: 1fr auto auto auto; justify-items: center; align-items: center; text-align: center; padding: 4vh 4vw; gap: 3vh; }
.clock { font-size: 4.5em; font-weight: 300; font-variant-numeric: tabular-nums; margin-top: .3em; color: var(--accent); }
.date { color: var(--muted); }
.promo-card { background: linear-gradient(135deg, #1e3a8a, #3b82f6); color: #ffffff; border-radius: 24px; padding: 3vh 4vw; min-width: min(80vw, 900px); box-shadow: 0 18px 40px rgba(30, 58, 138, .28); }
.promo-tag { text-transform: uppercase; letter-spacing: .12em; font-size: .7em; opacity: .85; }
.promo-name { font-size: 2em; font-weight: 800; margin: .2em 0; }
.promo-deal { font-size: 1.3em; }
.dots { display: flex; gap: 8px; justify-content: center; margin-top: 1em; }
.dots span { width: 9px; height: 9px; border-radius: 50%; background: rgba(255,255,255,.4); }
.dots span.on { background: #fff; }
.pay-with { color: var(--muted); }
.hint { color: var(--muted); font-size: .7em; }

/* sale */
.sale { height: 100%; display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); }
.items { display: flex; flex-direction: column; min-height: 0; padding: 3vh 0 0; }
.items-head { display: flex; justify-content: space-between; align-items: center; gap: 1em; padding: 0 2.5vw 1.5vh; border-bottom: 2px solid var(--line); }
.items-head b { color: var(--accent); }
.member { color: var(--badge); background: var(--hl); border-radius: 999px; padding: .25em .8em; font-size: .8em; font-weight: 600; }
.member i { color: var(--caramel); }
.list { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: none; }
/* item rows, as on the cashier's screen: name and price per unit, quantity box, line total */
.line { display: grid; grid-template-columns: minmax(0, 1fr) minmax(4.5em, auto); gap: 1em; align-items: center; padding: 1.3vh 2.5vw; border-bottom: 1px solid var(--line); border-left: 5px solid transparent; }
.line.last { background: var(--hl); border-left-color: var(--caramel); }
.ln-main { min-width: 0; }
.ln-name { font-weight: 700; line-height: 1.25; }
.ln-opts { color: var(--muted); font-size: .8em; }
.ln-sub { color: var(--muted); font-weight: 400; font-size: .8em; font-variant-numeric: tabular-nums; }
.ln-sub b { color: var(--text); font-weight: 800; }
.ln-promo { color: var(--save); font-size: .78em; font-weight: 600; }
.ln-total { text-align: right; font-weight: 800; font-variant-numeric: tabular-nums; white-space: nowrap; }
/* summary along the bottom, as on the cashier's screen */
.summary { background: var(--panel); border-top: 1px solid var(--line); box-shadow: 0 -6px 18px rgba(15, 23, 42, .05); padding: 2vh 2.5vw 2.4vh; display: grid; gap: 1vh; }
.rows { display: grid; gap: .6vh; font-size: .85em; }
.r { display: flex; justify-content: space-between; align-items: baseline; gap: 1em; font-variant-numeric: tabular-nums; }
.r > span:first-child { min-width: 0; }
.r > span:last-child { white-space: nowrap; }
.r i { font-size: .85em; margin-right: .3em; }
.r .code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .9em; letter-spacing: .04em; }
.r .sub { color: var(--muted); font-size: .85em; font-weight: 400; }
.r.save, .saved { color: var(--save); }
.total { display: flex; justify-content: space-between; align-items: baseline; gap: 1em; border-top: 1px dashed var(--line); padding-top: 1.2vh; font-weight: 800; }
.total span { font-size: 1.5em; }
.total b { font-size: 2.3em; line-height: 1.05; font-variant-numeric: tabular-nums; color: var(--accent); }
.khr-total { display: flex; justify-content: space-between; align-items: baseline; gap: 1em; margin-top: -.6vh; color: var(--muted); font-variant-numeric: tabular-nums; }
.khr-total span { font-size: .75em; font-weight: 600; }
.khr-total b { font-size: 1.1em; color: var(--text); }
.r.gift { background: var(--hl); color: var(--badge); border-radius: 12px; padding: 1vh 1vw; font-weight: 600; }
.saved { display: inline-flex; align-items: center; gap: .5em; justify-self: start; font-weight: 600; font-size: .9em;
  background: color-mix(in srgb, var(--save) 12%, transparent); border-radius: 999px; padding: .3em .9em; }
.saved i { font-size: .9em; }
.saved b { font-weight: 800; }
.paying { display: grid; gap: .8vh; background: var(--bg); border: 1px solid var(--line); border-radius: 14px; padding: 1.6vh 1.2vw; }
.paying .big { font-size: 1.3em; font-weight: 800; }
.paying .change { color: var(--accent); }
/* right side: pictures, promotions or KHQR */
.media { position: relative; background: var(--panel); border-left: 1px solid var(--line); box-shadow: var(--side-shadow); min-height: 0; overflow: hidden; display: grid; }
.pay-qr { display: flex; flex-direction: column; justify-content: center; gap: 3vh; padding: 4vh 3vw; }
.slides, .slide { position: absolute; inset: 0; }
.slide .bg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; filter: blur(28px) brightness(.85); transform: scale(1.15); }
.slide .pic { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.dots.on-pic { position: absolute; bottom: 2.4vh; inset-inline: 0; }
.dots.on-pic span { background: rgba(255, 255, 255, .5); box-shadow: 0 0 0 1px rgba(0, 0, 0, .15); }
.dots.on-pic span.on { background: #fff; }
.media-promo { display: grid; place-items: center; padding: 4vh 3vw; }
.promo-card.tall { min-width: 0; width: 100%; padding: 6vh 3vw; text-align: center; }
.media-welcome { display: grid; place-content: center; justify-items: center; gap: 2vh; text-align: center; padding: 4vh 3vw; }
.media-welcome h2 { margin: 0; font-size: 2em; line-height: 1.15; }
.slide-enter-active, .slide-leave-active { transition: opacity .8s ease; }
.slide-enter-from, .slide-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .slide-enter-active, .slide-leave-active, .fade-enter-active, .fade-leave-active, .item-enter-active { transition: none; } }
.scan { text-align: center; font-size: 1.6em; font-weight: 800; }
.khqr-card { background: #fff; border-radius: 22px; overflow: hidden; width: min(100%, 52vh); margin: 0 auto; border: 1px solid var(--line); box-shadow: var(--shadow); }
.khqr-head { background: #e1232e; color: #fff; text-align: center; font-weight: 900; letter-spacing: .15em; padding: 1.4vh; }
.khqr-card img { display: block; width: 86%; margin: 2.4vh auto .6vh; }
.khqr-amount { text-align: center; color: #111; font-size: 1.8em; font-weight: 900; padding-bottom: 2vh; }
.small-muted { text-align: center; color: var(--muted); font-size: .8em; }

/* done */
.done { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 1.5vh; }
.check { width: 14vh; height: 14vh; border-radius: 50%; background: var(--save); color: #fff; box-shadow: 0 12px 30px rgba(47, 125, 50, .3); display: grid; place-items: center; font-size: 7vh; animation: pop .4s ease-out; }
.check i { font-size: 7vh; font-weight: 900; }
.order-no { text-align: center; }
.order-no div { color: var(--muted); }
.order-no b { font-size: 4.2em; line-height: 1; color: var(--accent); }
.khr { display: block; font-size: 1.6em; font-weight: 700; color: var(--muted); font-variant-numeric: tabular-nums; }
.change { background: var(--panel); border: 1px solid var(--line); box-shadow: var(--shadow); border-radius: 20px; padding: 2vh 4vw; margin-top: 2vh; }
.change b { color: var(--accent); }
.change div { color: var(--muted); }
.change b { font-size: 3.6em; font-variant-numeric: tabular-nums; }
.done-meta { color: var(--muted); }
.done-meta .small { font-size: .7em; margin-top: .4em; }
.come-again { margin-top: 2vh; font-size: 1.2em; color: var(--accent); font-weight: 600; }

.fade-enter-active, .fade-leave-active { transition: opacity .5s, transform .5s; }
.fade-enter-from, .fade-leave-to { opacity: 0; transform: translateY(12px); }
.item-enter-active { transition: all .35s ease-out; }
.item-enter-from { opacity: 0; transform: translateX(-20px); }
@keyframes pop { from { transform: scale(.4); opacity: 0; } to { transform: scale(1); opacity: 1; } }

@media (max-width: 800px) {
  /* Portrait screens: items fill the top, totals stay at the bottom */
  .sale { grid-template-columns: 1fr; grid-template-rows: minmax(0, 1fr) auto; }
  .media { min-height: 34vh; border-left: 0; border-top: 1px solid var(--line); }
  .cd { font-size: 18px; }
}
.brown-head { background: #5b3a1e; }
.brown-sub { font-size: 1em; font-weight: 700; padding: 0 1em 2vh; }
.idle-link .khqr-card { width: min(80vw, 40vh); }
</style>
