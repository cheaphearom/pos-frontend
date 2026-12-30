<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
import { CASHIER_PAGES } from '@/utils/cashier';
import { useDark } from '@/composables/useDark';
import LangSwitch from '@/components/LangSwitch.vue';
import { COPYRIGHT } from '@/utils/copyright';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { Role } from '@/api/types';
import { ROLE_LABEL } from '@/api/types';
import { useApp } from '@/stores/app';
import { useAuth } from '@/stores/auth';
import ApprovalPinDialog from '@/components/ApprovalPinDialog.vue';

// Admin portal: pop-ups open as a panel on the right (styles.css, body.admin-ui). The cashier screen,
// barista screen and customer display are outside this layout and keep their centred pop-ups.
// Like the Sales panel: a click outside an admin panel closes it (press and release both outside,
// so selecting text in a form and letting go outside does not close it). Yes/No confirmations are left alone.
let pressedOn: EventTarget | null = null;
const onPress = (e: PointerEvent) => (pressedOn = e.target);
function onOutsideClick(e: MouseEvent) {
  const mask = e.target as HTMLElement;
  if (pressedOn !== mask || !mask.classList?.contains('p-dialog-mask')) return;
  if (mask.querySelector(':scope > .p-confirmdialog')) return;
  const masks = document.querySelectorAll('.p-dialog-mask');
  if (masks[masks.length - 1] !== mask) return; // only the top panel
  (mask.querySelector(':scope > .p-dialog .p-dialog-close-button') as HTMLElement | null)?.click();
}
onMounted(() => {
  document.body.classList.add('admin-ui');
  document.addEventListener('pointerdown', onPress, true);
  document.addEventListener('click', onOutsideClick, true);
});
onBeforeUnmount(() => {
  document.body.classList.remove('admin-ui');
  document.removeEventListener('pointerdown', onPress, true);
  document.removeEventListener('click', onOutsideClick, true);
});

const auth = useAuth();
const pinDlg = ref(false);
const app = useApp();
const route = useRoute();
const router = useRouter();
const open = ref(false);

/** Sidebar with details (icon + name) or icons only. The ☰ button switches it on a computer (remembered on this
 *  browser); on a phone (≤ 900px) the same button slides the full menu in, as before. */
const MINI_KEY = 'pos.sidebarMini';
const readMini = () => { try { return localStorage.getItem(MINI_KEY) === '1'; } catch { return false; } };
const mini = ref(readMini());
const narrow = ref(false);
const updateNarrow = () => (narrow.value = window.matchMedia('(max-width: 900px)').matches);
onMounted(() => { updateNarrow(); window.addEventListener('resize', updateNarrow); });
onBeforeUnmount(() => window.removeEventListener('resize', updateNarrow));
/** icons only is a computer thing; the phone menu always shows names */
const iconsOnly = computed(() => mini.value && !narrow.value);
function setMini(v: boolean) {
  mini.value = v;
  try { localStorage.setItem(MINI_KEY, v ? '1' : '0'); } catch { /* private window: not remembered */ }
}
function toggleMenu() {
  if (narrow.value) open.value = !open.value;
  else setMini(!mini.value);
}
/** icons only: the search icon opens the full sidebar with the search box ready */
async function openSearch() {
  setMini(false);
  await nextTick();
  navSearch.value?.focus();
}

/** keywords: other words the sidebar search finds the page by */
interface NavItem { to: string; label: string; icon: string; roles?: Role[]; perm?: string; keywords?: string }
const sections: { title: string; items: NavItem[] }[] = [
  { title: 'Overview', items: [
    { to: '/', label: 'Dashboard', icon: 'pi pi-home' },
    { to: '/reports', label: 'Reports', icon: 'pi pi-chart-bar', roles: ['STORE_MANAGER'], keywords: 'sales report profit busy hours export' },
  ] },
  { title: 'Selling', items: [
    { to: '/sales', label: 'Sales', icon: 'pi pi-receipt' },
    { to: '/brown-checkouts', label: 'BROWN checkouts', icon: 'pi pi-mobile', keywords: 'brown app checkout quote order abandoned' },
    { to: '/shifts', label: 'Shifts', icon: 'pi pi-clock' },
    { to: '/z-reports', label: 'End of day (Z)', icon: 'pi pi-lock', roles: ['STORE_MANAGER'], keywords: 'z report close day x report' },
    { to: '/kitchen', label: 'Barista screen', icon: 'pi pi-th-large', keywords: 'kitchen queue orders' },
    { to: '/customers', label: 'Customers', icon: 'pi pi-heart', keywords: 'members loyalty points' },
    { to: '/member-types', label: 'Member types', icon: 'pi pi-id-card', perm: 'marketing', keywords: 'staff gstaff isi gisi customer type' },
    { to: '/wallet-cards', label: 'Wallet cards', icon: 'pi pi-credit-card', roles: ['STORE_MANAGER'], keywords: 'top up balance card' },
  ] },
  { title: 'Catalogue & stock', items: [
    { to: '/products', label: 'Products', icon: 'pi pi-box', keywords: 'items menu prices photo sku barcode' },
    { to: '/categories', label: 'Categories', icon: 'pi pi-tags', perm: 'catalogue' },
    { to: '/modifiers', label: 'Drink options', icon: 'pi pi-sliders-v', roles: ['STORE_MANAGER'], keywords: 'size sugar ice milk add-on modifiers' },
    { to: '/recipes', label: 'Recipes', icon: 'pi pi-book', roles: ['STORE_MANAGER'] },
    { to: '/production', label: 'Bakery production', icon: 'pi pi-sun', keywords: 'baking waste batch' },
    { to: '/inventory', label: 'Inventory', icon: 'pi pi-warehouse', roles: ['STORE_MANAGER'], keywords: 'stock count adjust' },
    { to: '/transfers', label: 'Transfers', icon: 'pi pi-arrow-right-arrow-left', roles: ['STORE_MANAGER'], keywords: 'stock move between stores' },
  ] },
  { title: 'Marketing', items: [
    { to: '/promotions', label: 'Promotions', icon: 'pi pi-megaphone', roles: ['STORE_MANAGER'], keywords: 'discount happy hour buy x get y' },
    { to: '/coupons', label: 'Coupons', icon: 'pi pi-ticket', roles: ['STORE_MANAGER'] },
    { to: '/vouchers', label: 'Gift vouchers', icon: 'pi pi-gift', roles: ['STORE_MANAGER'], keywords: 'gift card' },
    { to: '/customer-display', label: 'Customer display', icon: 'pi pi-desktop', perm: 'display', keywords: 'second screen slides' },
  ] },
  { title: 'Purchasing', items: [
    { to: '/purchase-orders', label: 'Purchase orders', icon: 'pi pi-file-edit', roles: ['STORE_MANAGER'], keywords: 'buy order receive po' },
    { to: '/suppliers', label: 'Suppliers', icon: 'pi pi-truck', roles: ['STORE_MANAGER'] },
  ] },
  { title: 'Administration', items: [
    { to: '/users', label: 'Users', icon: 'pi pi-users', roles: ['STORE_MANAGER'], keywords: 'staff cashier manager accounts generate' },
    { to: '/stores', label: 'Stores', icon: 'pi pi-building', perm: 'stores' },
    { to: '/zones', label: 'Zones', icon: 'pi pi-map', perm: 'stores', keywords: 'area region' },
    { to: '/printers', label: 'Printers', icon: 'pi pi-print', roles: ['STORE_MANAGER'], keywords: 'receipt kitchen ip network cash drawer' },
    { to: '/tills', label: 'Tills', icon: 'pi pi-th-large', roles: ['STORE_MANAGER'], keywords: 'pin sign in login device counter tablet lock' },
    { to: '/store-groups', label: 'Store groups', icon: 'pi pi-sitemap', perm: 'pricing', keywords: 'group prices' },
    { to: '/price-groups', label: 'Price groups', icon: 'pi pi-tags', perm: 'pricing', keywords: 'price list brown app prices' },
    { to: '/delivery-partners', label: 'Delivery partners', icon: 'pi pi-car', perm: 'pricing', keywords: 'grab foodpanda nham24 payouts' },
    { to: '/audit', label: 'Audit log', icon: 'pi pi-shield', roles: ['STORE_MANAGER'], keywords: 'history security' },
    { to: '/integrations', label: 'Integrations', icon: 'pi pi-link', perm: 'integrations', keywords: 'api keys webhooks' },
    { to: '/integration-log', label: 'API log', icon: 'pi pi-code', roles: ['SUPER_ADMIN'], keywords: 'developer brown request response debug calls' },
    { to: '/monitor', label: 'System monitor', icon: 'pi pi-chart-line', perm: 'monitor', keywords: 'telegram health logs' },
  ] },
];
const visible = computed(() =>
  sections
    .map((s) => ({ ...s, items: s.items.filter((i) => (!i.roles || auth.can(...i.roles)) && (!i.perm || auth.has(i.perm)) && (auth.role !== 'CASHIER' || CASHIER_PAGES.includes(i.to))) }))
    .filter((s) => s.items.length),
);
/** Cashiers use the POS only: their few other pages (Sales, Bakery production) open without the portal menu,
 *  with a "Back to POS" button and links to their pages. */
const cashier = computed(() => auth.role === 'CASHIER');
const cashierLinks = computed(() => visible.value.flatMap((s) => s.items));
/** Sidebar search: filters the menu by page name, section or keyword. Enter opens the first match, Esc clears,
 *  "/" anywhere (outside a text box) jumps to it. */
const navQuery = ref('');
const navSearch = ref<HTMLInputElement | null>(null);
const shown = computed(() => {
  const words = navQuery.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return visible.value;
  return visible.value
    .map((s) => ({ ...s, items: s.items.filter((i) => { const hay = `${i.label} ${s.title} ${i.keywords ?? ''}`.toLowerCase(); return words.every((w) => hay.includes(w)); }) }))
    .filter((s) => s.items.length);
});
function openFirst() {
  const first = shown.value[0]?.items[0];
  if (!first) return;
  navQuery.value = '';
  navSearch.value?.blur();
  router.push(first.to);
}
function clearNav() { navQuery.value = ''; navSearch.value?.blur(); }
function onSlash(e: KeyboardEvent) {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || cashier.value) return;
  const t = e.target as HTMLElement;
  if (t?.closest('input, textarea, select, [contenteditable="true"], .p-dialog')) return;
  e.preventDefault();
  if (narrow.value) open.value = true; // on a phone the menu slides in first
  if (iconsOnly.value) { openSearch(); return; }
  navSearch.value?.focus();
}
onMounted(() => window.addEventListener('keydown', onSlash));
onBeforeUnmount(() => window.removeEventListener('keydown', onSlash));
const isActive = (to: string) => (to === '/' ? route.path === '/' : route.path.startsWith(to));

/** The store picker: stores listed under their zone (e.g. Zone 21), stores in no zone last. A plain list when no store has a zone. */
const zoned = computed(() => app.stores.some((s) => s.zone));
const storeOptions = computed(() => {
  if (!zoned.value) return app.stores;
  const groups = new Map<string, { label: string; items: typeof app.stores }>();
  for (const s of app.stores) {
    const key = s.zone ?? '';
    if (!groups.has(key)) groups.set(key, { label: s.zone || 'No zone', items: [] });
    groups.get(key)!.items.push(s);
  }
  // zones by name (Zone 2 before Zone 10), "No zone" last
  return [...groups.entries()].sort(([a], [b]) => (!a ? 1 : !b ? -1 : a.localeCompare(b, undefined, { numeric: true }))).map(([, g]) => g);
});

const dark = useDark();

watch(() => route.path, () => (open.value = false));

async function logout() {
  await auth.logout();
  router.push('/login');
}
</script>

<template>
  <div class="shell" :class="{ open, cashier, mini: iconsOnly }">
    <aside v-if="!cashier" class="sidebar">
      <div class="brand"><span class="logo-clip"><img class="wordmark" src="/logo_white.svg" alt="LOK លក់" /></span><small>{{ app.currentStore?.name }}</small></div>
      <div v-if="iconsOnly" class="nav-search mini-search">
        <button type="button" class="nav-item search-btn" aria-label="Search menu" v-tooltip.right="'Search menu  /'" data-test="nav-search-mini" @click="openSearch"><i class="pi pi-search" /></button>
      </div>
      <div v-else class="nav-search">
        <i class="pi pi-search" />
        <input ref="navSearch" v-model="navQuery" type="search" placeholder="Search menu" aria-label="Search menu" data-test="nav-search"
          @keydown.enter.prevent="openFirst" @keydown.esc.prevent="clearNav" />
        <kbd v-if="!navQuery">/</kbd>
      </div>
      <nav>
        <div v-if="!shown.length" class="nav-none" data-test="nav-none">No page matches "{{ navQuery.trim() }}"</div>
        <div v-for="s in shown" :key="s.title" class="nav-section">
          <div class="nav-title">{{ s.title }}</div>
          <RouterLink v-for="i in s.items" :key="i.to" :to="i.to" class="nav-item" :class="{ active: isActive(i.to) }"
            :aria-label="iconsOnly ? i.label : undefined" v-tooltip.right="iconsOnly ? i.label : null">
            <i :class="i.icon" /> <span class="nav-label">{{ i.label }}</span>
          </RouterLink>
        </div>
      </nav>
      <p class="side-copy" data-test="side-copy" :title="iconsOnly ? COPYRIGHT : undefined"><span>{{ iconsOnly ? '©' : COPYRIGHT }}</span></p>
    </aside>
    <div v-if="!cashier" class="backdrop" @click="open = false" />

    <div class="main">
      <header class="topbar">
        <template v-if="cashier">
          <RouterLink to="/pos" class="back-pos"><Button label="Back to POS" icon="pi pi-arrow-left" data-test="back-to-pos" /></RouterLink>
          <nav class="cashier-links">
            <RouterLink v-for="i in cashierLinks" :key="i.to" :to="i.to" class="c-link" :class="{ active: isActive(i.to) }"><i :class="i.icon" /> {{ i.label }}</RouterLink>
          </nav>
        </template>
        <Button v-else icon="pi pi-bars" text rounded class="menu-btn"
          :aria-label="narrow ? 'Menu' : iconsOnly ? 'Show menu names' : 'Icons only'" v-tooltip.bottom="narrow ? null : iconsOnly ? 'Show menu names' : 'Icons only'"
          data-test="menu-toggle" @click="toggleMenu" />
        <div v-if="!cashier || app.stores.length > 1" class="store-pick">
          <i class="pi pi-building muted" />
          <Select
            v-model="app.currentStoreId"
            :options="storeOptions"
            option-label="name"
            option-value="id"
            :option-group-label="zoned ? 'label' : undefined"
            :option-group-children="zoned ? 'items' : undefined"
            :filter="app.stores.length > 6"
            :filter-fields="['code', 'name']"
            filter-placeholder="Find a store"
            placeholder="Select store"
            class="store-select"
            data-test="store-select"
            :disabled="app.stores.length <= 1"
          >
            <template #optiongroup="{ option }"><span class="zone-head" data-test="store-zone"><i class="pi pi-map" /> {{ option.label }}</span></template>
            <template #option="{ option }"><b class="mono">{{ option.code }}</b>&nbsp; {{ option.name }}</template>
          </Select>
        </div>
        <div class="spacer" />
        <RouterLink v-if="!cashier" to="/pos"><Button label="Open POS" icon="pi pi-shopping-cart" size="small" class="open-pos" aria-label="Open POS" /></RouterLink>
        <LangSwitch />
        <Button :icon="dark ? 'pi pi-sun' : 'pi pi-moon'" text rounded aria-label="Toggle dark mode" @click="dark = !dark" />
        <div class="user">
          <div class="name">{{ auth.user?.fullName }}</div>
          <div class="role">{{ auth.role ? ROLE_LABEL[auth.role] : '' }}</div>
        </div>
        <span class="avatar" aria-hidden="true">{{ (auth.user?.fullName ?? '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() }}</span>
        <Button v-if="auth.isManager" icon="pi pi-key" text rounded aria-label="My approval PIN" v-tooltip.bottom="'My approval PIN'" @click="pinDlg = true" />
        <ApprovalPinDialog v-model:visible="pinDlg" />
        <Button icon="pi pi-sign-out" text rounded aria-label="Log out" v-tooltip.bottom="'Log out'" @click="logout" />
      </header>
      <main>
        <Message v-if="!app.stores.length" severity="warn" class="page">
          You are not assigned to any store yet. Ask an administrator to add you to a store.
        </Message>
        <!-- each page (and each store switch) rises in softly -->
        <RouterView v-slot="{ Component, route }">
          <div :key="`${app.currentStoreId ?? 'none'}:${route.path}`" class="page-in"><component :is="Component" /></div>
        </RouterView>
      </main>
    </div>
  </div>
</template>

<style scoped>
.shell { display: flex; min-height: 100vh; }
.zone-head { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--text-3, #888); }
.sidebar {
  width: 236px; flex-shrink: 0; background: var(--sidebar); color: var(--sidebar-text);
  position: sticky; top: 0; height: 100vh; overflow-y: auto; overflow-x: hidden; padding: 16px 12px;
  display: flex; flex-direction: column;
  scrollbar-width: none; /* still scrolls, but no visible bar (Firefox, Chrome, Edge) */
}
.sidebar > nav { flex-shrink: 0; }
/* under the logo bar, stays with it while the menu scrolls */
.nav-search {
  position: sticky; top: 25px; z-index: 2; flex-shrink: 0; display: flex; align-items: center; gap: 8px;
  margin: -12px -12px 10px; padding: 10px 14px 10px; background: var(--sidebar);
}
.nav-search i { position: absolute; left: 26px; font-size: 13px; opacity: .55; pointer-events: none; }
.nav-search input {
  flex: 1; min-width: 0; height: 34px; padding: 0 30px 0 34px; border-radius: 8px; font: inherit; font-size: 13.5px;
  color: #fff; background: rgba(255, 255, 255, .07); border: 1px solid rgba(255, 255, 255, .1); outline: none;
}
.nav-search input::placeholder { color: var(--sidebar-text); opacity: .6; }
.nav-search input:focus { border-color: rgba(255, 255, 255, .35); background: rgba(255, 255, 255, .11); }
.nav-search input::-webkit-search-cancel-button { filter: invert(1); opacity: .6; cursor: pointer; }
.nav-search kbd {
  position: absolute; right: 22px; font: 600 11px/1 inherit; padding: 3px 6px; border-radius: 4px;
  color: var(--sidebar-text); opacity: .6; border: 1px solid rgba(255, 255, 255, .2); pointer-events: none;
}
.nav-none { padding: 8px 10px; font-size: 13px; opacity: .6; animation: fade-in .25s ease both; }
.nav-section { animation: fade-in .25s ease both; }
/* stays at the bottom while the menu scrolls, like the logo bar at the top; sidebar colour behind it */
.side-copy {
  position: sticky; bottom: -16px; z-index: 2; flex-shrink: 0; margin: auto -12px -16px; padding: 12px 20px 14px;
  font-size: 11px; line-height: 1.4; color: var(--sidebar-text); background: var(--sidebar); border-top: 1px solid rgba(255, 255, 255, .08);
}
.side-copy span { opacity: .55; }
.sidebar::-webkit-scrollbar { display: none; } /* older Chrome / Edge / Safari */
/* stays at the top while the menu scrolls; same height as the top bar; sidebar colour (darker in dark mode) */
.brand {
  position: sticky; top: -16px; z-index: 2; display: flex; align-items: center; gap: 10px; color: #fff; font-weight: 800; font-size: 17px;
  height: 60px; margin: -16px -12px 12px; padding: 0 20px; background: var(--sidebar); border-bottom: 1px solid rgba(255, 255, 255, .08);
}
/* the white LOK logo (tile, LOK and លក់), with the current store beside it */
.brand .wordmark { display: block; height: 40px; width: auto; flex-shrink: 0; }
.brand small { font-size: 11.5px; font-weight: 500; opacity: .6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100px; line-height: 1.25; }
.nav-section { margin-bottom: 14px; }
.nav-title { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; opacity: .5; padding: 6px 10px; }
.nav-item {
  position: relative; display: flex; align-items: center; gap: 11px; padding: 9px 10px; border-radius: 9px;
  color: var(--sidebar-text); text-decoration: none; font-weight: 500;
  transition: background .2s ease, color .2s ease, padding .2s ease;
}
.nav-item i { width: 18px; text-align: center; opacity: .8; transition: transform .2s cubic-bezier(.34, 1.56, .64, 1), opacity .2s, color .2s; }
.nav-item:hover i { transform: scale(1.15); opacity: 1; }
.nav-item:active { transform: scale(.97); }
.nav-item:hover { background: rgba(255, 255, 255, .06); color: #fff; }
.shell:not(.mini) .nav-item:not(.active):hover { padding-left: 14px; }
/* the open page: a tab in the page colour that runs to the sidebar's edge and curves out into the page above and
   below it (two corner pieces whose shadow fills the outside of a quarter circle; no images) */
.nav-item.active {
  --tab: var(--bg); --r: 16px;
  background: var(--tab); color: var(--p-primary-color); font-weight: 650;
  margin-right: -12px; border-radius: 22px 0 0 22px; z-index: 1;
  animation: tab-in .32s cubic-bezier(.22, 1, .36, 1);
}
.nav-item.active i { opacity: 1; color: var(--p-primary-color); animation: icon-pop .4s .08s cubic-bezier(.34, 1.56, .64, 1) both; }
.nav-item.active::before, .nav-item.active::after {
  content: ''; position: absolute; right: 0; width: var(--r); height: var(--r); background: transparent; pointer-events: none;
}
.nav-item.active::before { top: calc(-1 * var(--r)); border-bottom-right-radius: var(--r); box-shadow: calc(var(--r) / 2) calc(var(--r) / 2) 0 calc(var(--r) / 2) var(--tab); }
.nav-item.active::after { bottom: calc(-1 * var(--r)); border-top-right-radius: var(--r); box-shadow: calc(var(--r) / 2) calc(var(--r) / -2) 0 calc(var(--r) / 2) var(--tab); }
.nav-item.active:hover { background: var(--tab); color: var(--p-primary-color); }
/* dark mode: the page colour is dark, so the tab's text is light and its icon bright blue */
.app-dark .nav-item.active, .app-dark .nav-item.active:hover { color: var(--text); }
.app-dark .nav-item.active i { color: var(--accent-2); }
.avatar { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; background: var(--p-primary-color); color: #fff; font-weight: 800; font-size: 13px; flex-shrink: 0; }
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.topbar {
  height: 60px; display: flex; align-items: center; gap: 8px; padding: 0 16px;
  background: var(--surface); border-bottom: 1px solid var(--border); position: sticky; top: 0; z-index: 5;
}
.store-pick { display: flex; align-items: center; gap: 8px; }
.store-select { min-width: 240px; }
.spacer { flex: 1; }
.user { text-align: right; line-height: 1.2; margin-left: 6px; }
.user .name { font-weight: 600; }
.user .role { font-size: 12px; color: var(--text-2); }
.menu-btn { display: inline-flex; }
.sidebar { transition: width .25s cubic-bezier(.22, 1, .36, 1), padding .25s cubic-bezier(.22, 1, .36, 1); }
.nav-label { display: inline-block; max-width: 190px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; transition: opacity .2s ease .08s, max-width .25s ease; }
.logo-clip { display: block; flex-shrink: 0; }
/* icons only (computer): a narrow rail; names show as tooltips */
.mini .sidebar { width: 68px; padding-left: 10px; padding-right: 10px; }
.mini .brand { justify-content: center; padding: 0; margin-left: -10px; margin-right: -10px; }
.mini .brand small { display: none; }
.mini .logo-clip { width: 35px; height: 40px; overflow: hidden; }
.mini .logo-clip .wordmark { margin-left: -3px; }
.mini .nav-search { margin-left: -10px; margin-right: -10px; padding: 10px; justify-content: center; }
.mini .nav-title { height: 1px; padding: 0; margin: 4px 8px 8px; background: rgba(255, 255, 255, .1); font-size: 0; }
.mini .nav-item { justify-content: center; padding: 10px 0; gap: 0; }
.mini .nav-item i { font-size: 16px; }
.mini .nav-label { opacity: 0; max-width: 0; transition: none; }
.mini .nav-item.active { margin-right: -10px; margin-left: 2px; border-radius: 18px 0 0 18px; }
.mini .side-copy { margin-left: -10px; margin-right: -10px; padding: 12px 0 14px; text-align: center; }
.search-btn { width: 100%; height: 36px; border: 1px solid rgba(255, 255, 255, .1); background: rgba(255, 255, 255, .07); cursor: pointer; font: inherit; }
.mini-search .search-btn i { position: static; opacity: .8; font-size: 14px; }
.cashier-links { display: flex; gap: 4px; margin-left: 8px; overflow-x: auto; scrollbar-width: none; }
.c-link { display: inline-flex; align-items: center; gap: 7px; padding: 7px 12px; border-radius: 9px; color: var(--text-2); text-decoration: none; font-weight: 600; white-space: nowrap; }
.c-link:hover { background: var(--bg); }
.c-link.active { background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); }
.backdrop { display: none; }
@media (max-width: 900px) {
  .sidebar { position: fixed; left: 0; z-index: 20; transform: translateX(-100%); transition: transform .2s; }
  .open .sidebar { transform: none; }
  .open .backdrop { display: block; position: fixed; inset: 0; background: rgba(0, 0, 0, .35); z-index: 15; }
  .menu-btn { display: inline-flex; }
  .user { display: none; }
  .store-select { min-width: 0; width: 180px; }
}
/* phones: the top bar fits the screen (no sideways scroll) */
@media (max-width: 600px) {
  .topbar { gap: 4px; padding: 0 8px; }
  .store-pick { flex: 1 1 auto; min-width: 0; }
  .store-pick > .pi, .avatar, .spacer { display: none; }
  .store-select { width: 100%; }
  .topbar :deep(.open-pos .p-button-label) { display: none; }
  .back-pos :deep(.p-button-label) { display: none; }
  .c-link { padding: 7px 8px; }
}

/* motion */
.page-in { animation: page-in .32s cubic-bezier(.22, 1, .36, 1) both; }
@keyframes page-in { from { opacity: 0; transform: translateY(8px); } }
@keyframes tab-in { from { opacity: .3; transform: translateX(14px); } }
@keyframes icon-pop { 0% { transform: scale(.7); } 60% { transform: scale(1.18); } 100% { transform: scale(1); } }
@keyframes fade-in { from { opacity: 0; transform: translateY(-3px); } }
@media (prefers-reduced-motion: reduce) {
  .page-in, .nav-section, .nav-none, .nav-item, .nav-item i, .nav-item.active, .nav-item.active i, .sidebar, .nav-label {
    animation: none !important; transition: none !important;
  }
}
</style>
