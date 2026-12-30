<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '@/api/client';
import { ROLE_LABEL, type Role } from '@/api/types';
import { useNotify } from '@/composables/useNotify';
import { usePagedList } from '@/composables/usePagedList';
import { useApp } from '@/stores/app';
import { useAuth } from '@/stores/auth';
import { dateTime } from '@/utils/format';
import { ADMIN_PERMISSIONS } from '@/utils/permissions';
import { downloadXlsx } from '@/utils/xlsx';

const auth = useAuth();
const app = useApp();
const notify = useNotify();
const list = usePagedList('/users', { search: '', role: null, storeId: null });

/** Who may give which role: super admins any; admins allowed Users also store managers; others cashiers. */
const roleOptions = computed(() =>
  (Object.keys(ROLE_LABEL) as Role[])
    .filter((r) => auth.isAdmin || r === 'CASHIER' || (r === 'STORE_MANAGER' && auth.role === 'ADMIN' && auth.has('users')) || r === form.role)
    .map((r) => ({ value: r, label: ROLE_LABEL[r] })),
);
/** Super admins and admins work in every store. */
const allStores = (r: Role) => r === 'SUPER_ADMIN' || r === 'ADMIN';
const permLabel = (k: string) => ADMIN_PERMISSIONS.find((p) => p.key === k)?.label ?? k;
const allRoles = Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label }));
const severity: Record<Role, string> = { SUPER_ADMIN: 'danger', ADMIN: 'warn', STORE_MANAGER: 'info', CASHIER: 'secondary' };

/** Zones (e.g. Zone 21): a store manager given a zone opens every store in it. Super admins and admins give them. */
const canZones = computed(() => auth.role === 'SUPER_ADMIN' || auth.role === 'ADMIN');
const zones = ref<{ name: string; stores: { code: string }[] }[]>([]);
async function loadZones() {
  if (!canZones.value) return;
  try { zones.value = (await api.get<{ zones: typeof zones.value }>('/zones')).zones; } catch { zones.value = []; }
}
const zoneLabel = (z: { name: string; stores: unknown[] }) => `${z.name} (${z.stores.length} store${z.stores.length === 1 ? '' : 's'})`;
/** The Stores column: zones first, then the stores given one by one */
const storesText = (u: any) => [...(u.zones ?? []), ...u.stores.map((s: any) => s.code)].join(', ') || '—';

const dialog = ref(false);
const saving = ref(false);
const empty = () => ({ id: '', email: '', fullName: '', phone: '', password: '', role: 'CASHIER' as Role, storeIds: [] as string[], zones: [] as string[], permissions: [] as string[], isActive: true,
  pin: '', hasPin: false, pinLocked: false, removePin: false, hadEmail: false });
/** Cashiers and store managers can sign in on a set-up till with a 4-digit PIN */
const pinRole = (r: Role) => r === 'CASHIER' || r === 'STORE_MANAGER';
/** A cashier may have no email: they sign in on tills with name + PIN only */
const emailNeeded = computed(() => form.role !== 'CASHIER');
const passwordNeeded = computed(() => !!form.email.trim() && !form.hadEmail);
const form = reactive(empty());

function open(u?: any) {
  Object.assign(form, u ? { ...u, email: u.email ?? '', hadEmail: !!u.email, pin: '', removePin: false, phone: u.phone ?? '', password: '', storeIds: u.stores.map((s: any) => s.id), zones: [...(u.zones ?? [])], permissions: [...(u.permissions ?? [])] } : { ...empty(), storeIds: app.currentStoreId ? [app.currentStoreId] : [] });
  dialog.value = true;
}
async function save() {
  saving.value = true;
  try {
    if (form.pin && !/^\d{4}$/.test(form.pin)) throw new Error('The PIN must be 4 digits');
    const body: any = {
      ...(form.email.trim() && { email: form.email.trim() }), fullName: form.fullName, phone: form.phone || undefined, role: form.role,
      storeIds: allStores(form.role) ? [] : form.storeIds,
      ...(canZones.value && { zones: form.role === 'STORE_MANAGER' ? form.zones : [] }),
      // only a super admin gives permissions, and only to admins
      ...(auth.isAdmin && { permissions: form.role === 'ADMIN' ? form.permissions : [] }),
    };
    if (form.password) body.password = form.password;
    if (pinRole(form.role) && form.pin) body.pin = form.pin;
    else if (form.removePin) body.pin = '';
    if (form.id) await api.patch(`/users/${form.id}`, { ...body, isActive: form.isActive });
    else await api.post('/users', body);
    notify.success('User saved', form.fullName);
    dialog.value = false;
    list.load();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}

/** Export: every user that matches the filters, as an Excel file (no passwords) */
const exporting = ref(false);
async function exportExcel() {
  exporting.value = true;
  try {
    const rows: any[] = [];
    const q = new URLSearchParams();
    if (list.filters.search) q.set('search', list.filters.search);
    if (list.filters.role) q.set('role', list.filters.role);
    if (list.filters.storeId) q.set('storeId', list.filters.storeId);
    for (let page = 1; ; page++) {
      q.set('page', String(page)); q.set('limit', '200');
      const r = await api.get<{ data: any[]; meta: { totalPages: number } }>(`/users?${q}`);
      rows.push(...r.data);
      if (page >= r.meta.totalPages) break;
    }
    downloadXlsx(`users-${stamp()}.xlsx`, [{
      name: 'Users',
      columns: [
        { key: 'fullName', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' },
        { key: 'role', label: 'Role' }, { key: 'stores', label: 'Stores' }, { key: 'storeNames', label: 'Store names' },
        { key: 'zones', label: 'Zones' }, { key: 'active', label: 'Active' }, { key: 'lastLogin', label: 'Last login' }, { key: 'created', label: 'Created' },
      ],
      rows: rows.map((u) => ({
        fullName: u.fullName, email: u.email, phone: u.phone ?? '', role: ROLE_LABEL[u.role as Role] ?? u.role,
        stores: allStores(u.role) ? 'All stores' : u.stores.map((x: any) => x.code).join(', '),
        storeNames: allStores(u.role) ? '' : u.stores.map((x: any) => x.name).join(', '),
        zones: (u.zones ?? []).join(', '), active: u.isActive ? 'Yes' : 'No',
        lastLogin: u.lastLoginAt ? dateTime(u.lastLoginAt) : 'never', created: dateTime(u.createdAt),
      })),
    }]);
    notify.success('Exported', `${rows.length} user(s)`);
  } catch (e) { notify.error(e); } finally { exporting.value = false; }
}
const stamp = () => { const d = new Date(); const z = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}`; };

/** Generate: one click, a new store manager and two new cashiers in every chosen store */
const canGenerate = computed(() => auth.role === 'SUPER_ADMIN' || (auth.role === 'ADMIN' && auth.has('users')));
const myDomain = computed(() => auth.user?.email?.split('@')[1] ?? '');
const gen = reactive({ open: false, saving: false, storeIds: [] as string[], domain: '', managerPassword: '', cashierPassword: '', result: null as null | { domain: string; stores: number; users: any[] } });
const genStores = computed(() => gen.storeIds.length || app.stores.length);
const genReady = computed(() => gen.managerPassword.length >= 8 && gen.cashierPassword.length >= 8 && gen.managerPassword !== gen.cashierPassword);
function openGenerate() {
  Object.assign(gen, { open: true, saving: false, storeIds: app.stores.map((x) => x.id), domain: '', managerPassword: '', cashierPassword: '', result: null });
}
function closeGenerate() {
  // the typed passwords live only in this window: forget them
  Object.assign(gen, { open: false, managerPassword: '', cashierPassword: '', result: null });
  lastPasswords = { manager: '', cashier: '' };
}
let lastPasswords = { manager: '', cashier: '' };
function downloadGenerated() {
  if (!gen.result) return;
  downloadXlsx(`new-users-${stamp()}.xlsx`, [{
    name: 'New users',
    columns: [
      { key: 'storeCode', label: 'Store' }, { key: 'storeName', label: 'Store name' }, { key: 'role', label: 'Role' },
      { key: 'fullName', label: 'Name' }, { key: 'email', label: 'Email (login)' }, { key: 'password', label: 'Password' },
    ],
    rows: gen.result.users.map((u) => ({ ...u, role: ROLE_LABEL[u.role as Role], password: u.role === 'STORE_MANAGER' ? lastPasswords.manager : lastPasswords.cashier })),
  }]);
}
async function generate() {
  gen.saving = true;
  try {
    const all = gen.storeIds.length === app.stores.length;
    const r = await api.post<{ domain: string; stores: number; users: any[] }>('/users/generate', {
      ...(!all && { storeIds: gen.storeIds }),
      managerPassword: gen.managerPassword, cashierPassword: gen.cashierPassword,
      ...(gen.domain.trim() && { emailDomain: gen.domain.trim() }),
    });
    lastPasswords = { manager: gen.managerPassword, cashier: gen.cashierPassword };
    gen.result = r; gen.managerPassword = ''; gen.cashierPassword = '';
    downloadGenerated();
    notify.success('Users generated', `${r.users.length} user(s) in ${r.stores} store(s)`);
    list.load();
  } catch (e) { notify.error(e); } finally { gen.saving = false; }
}

onMounted(() => { list.load(); loadZones(); });
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div><h1>Users</h1><div class="sub">Staff accounts and which stores they work in</div></div>
      <div class="actions">
        <Button label="Export Excel" icon="pi pi-file-excel" severity="secondary" outlined :loading="exporting" data-test="users-export" @click="exportExcel" />
        <Button v-if="canGenerate" label="Generate users" icon="pi pi-users" severity="secondary" data-test="users-generate" @click="openGenerate" />
        <Button label="New user" icon="pi pi-user-plus" @click="open()" />
      </div>
    </div>
    <div class="card">
      <div class="toolbar">
        <IconField><InputIcon class="pi pi-search" /><InputText v-model="list.filters.search" placeholder="Name or email" /></IconField>
        <Select v-model="list.filters.role" :options="allRoles" option-label="label" option-value="value" placeholder="All roles" show-clear />
        <Select v-model="list.filters.storeId" :options="app.stores" option-label="name" option-value="id" placeholder="All stores" show-clear />
      </div>
      <DataTable :value="list.rows.value" lazy paginator :rows="list.page.rows" :first="list.page.first" :total-records="list.total.value"
        :loading="list.loading.value" size="small" @page="list.onPage" @row-click="open($event.data)" :row-class="() => 'clickable'">
        <Column header="Name">
          <template #body="{ data }">{{ data.fullName }} <Tag v-if="!data.isActive" value="inactive" severity="secondary" /><Tag v-if="data.hasPin" :value="data.pinLocked ? 'PIN locked' : 'PIN'" :severity="data.pinLocked ? 'danger' : 'info'" icon="pi pi-th-large" class="pin-tag" data-test="user-pin" /><div class="small muted">{{ data.email ?? 'No email · signs in on tills with PIN' }}</div></template>
        </Column>
        <Column header="Role"><template #body="{ data }"><Tag :value="ROLE_LABEL[data.role as Role]" :severity="severity[data.role as Role]" /></template></Column>
        <Column header="Stores"><template #body="{ data }"><span data-test="user-stores">{{ allStores(data.role) ? 'All stores' : storesText(data) }}</span><div v-if="data.role === 'ADMIN'" class="small muted" data-test="user-perms">{{ data.permissions?.length ? data.permissions.map(permLabel).join(' · ') : 'Store manager rights only' }}</div></template></Column>
        <Column header="Last login"><template #body="{ data }">{{ dateTime(data.lastLoginAt) || 'never' }}</template></Column>
      </DataTable>
    </div>

    <Dialog v-model:visible="dialog" :header="form.id ? 'Edit user' : 'New user'" modal :style="{ width: '560px' }" :breakpoints="{ '720px': '95vw' }">
      <form class="form" @submit.prevent="save">
        <div class="form-2">
          <div class="field"><label>Full name *</label><InputText v-model="form.fullName" required /></div>
          <div class="field"><label>Phone</label><InputText v-model="form.phone" /></div>
        </div>
        <div class="field">
          <label>Email{{ emailNeeded ? ' *' : '' }}</label>
          <InputText v-model="form.email" type="email" :required="emailNeeded" data-test="user-email" />
          <span v-if="!emailNeeded" class="hint">Not needed for a cashier: without an email they sign in on tills with their name and PIN only (not the portal).</span>
        </div>
        <div v-if="form.email.trim()" class="field">
          <label>{{ passwordNeeded ? 'Password *' : 'New password' }}</label>
          <Password v-model="form.password" :required="passwordNeeded" toggle-mask fluid :input-props="{ autocomplete: 'new-password', minlength: 8 }" />
          <span class="hint">{{ passwordNeeded ? '' : 'Leave empty to keep the current password. ' }}At least 8 characters.</span>
        </div>
        <div v-if="pinRole(form.role)" class="field" data-test="user-pin-field">
          <label>Till PIN{{ !form.email.trim() && !form.hasPin ? ' *' : '' }}
            <Tag v-if="form.hasPin && !form.removePin" :value="form.pinLocked ? 'Locked (too many wrong PINs)' : 'Has a PIN'" :severity="form.pinLocked ? 'danger' : 'info'" class="pin-tag" /></label>
          <div class="row" style="gap: 8px">
            <InputText v-model="form.pin" inputmode="numeric" maxlength="4" pattern="\d{4}" autocomplete="off" :placeholder="form.hasPin ? 'New PIN' : '4 digits'" style="width: 140px" :class="{ 'pin-in': !!form.pin }"
              :required="!form.email.trim() && !form.hasPin" data-test="user-pin-input" @input="form.pin = form.pin.replace(/\D/g, '').slice(0, 4); form.removePin = false" />
            <Button v-if="form.hasPin && form.email.trim()" :label="form.removePin ? 'PIN will be removed' : 'Remove PIN'" size="small" severity="secondary" :outlined="!form.removePin" text
              @click="form.removePin = !form.removePin; form.pin = ''" />
          </div>
          <span class="hint">4 digits, typed on a set-up till after tapping their name. {{ form.hasPin ? 'Typing a new PIN also unlocks it.' : '' }} They can change it on the till.</span>
        </div>
        <div class="form-2">
          <div class="field"><label>Role *</label><Select v-model="form.role" :options="roleOptions" option-label="label" option-value="value" :disabled="form.id === auth.user?.id" /></div>
          <div v-if="!allStores(form.role)" class="field">
            <label>Stores{{ form.role === 'STORE_MANAGER' && canZones ? '' : ' *' }}</label>
            <MultiSelect v-model="form.storeIds" :options="app.stores" option-label="name" option-value="id" placeholder="Select stores" display="chip" />
          </div>
        </div>
        <div v-if="form.role === 'STORE_MANAGER' && canZones" class="field" data-test="user-zones">
          <label>Zones</label>
          <MultiSelect v-model="form.zones" :options="zones" :option-label="zoneLabel" option-value="name" placeholder="Select zones" display="chip" :empty-message="'No zones yet: create them on the Zones page'" />
          <span class="hint">The manager opens every store in these zones, and stores added to them later. Give stores, zones or both.</span>
        </div>
        <div v-if="form.role === 'ADMIN'" class="field" data-test="admin-perms">
          <label>What this admin may do <span class="hint">(always: everything a store manager does, in all stores)</span></label>
          <template v-if="auth.isAdmin">
            <label v-for="p in ADMIN_PERMISSIONS" :key="p.key" class="row perm"><Checkbox v-model="form.permissions" :value="p.key" :input-id="'perm-' + p.key" /> <span>{{ p.label }}<span v-if="p.hint" class="muted small"> · {{ p.hint }}</span></span></label>
          </template>
          <div v-else class="small">{{ form.permissions.length ? form.permissions.map(permLabel).join(' · ') : 'Store manager rights only' }} <span class="muted">(only a super admin changes this)</span></div>
        </div>
        <label v-if="form.id && form.id !== auth.user?.id" class="row"><ToggleSwitch v-model="form.isActive" /> Active (can log in)</label>
        <div class="row" style="justify-content: flex-end"><Button type="submit" label="Save" icon="pi pi-check" :loading="saving" /></div>
      </form>
    </Dialog>

    <Dialog :visible="gen.open" header="Generate users" modal :style="{ width: '620px' }" :breakpoints="{ '720px': '95vw' }" data-test="gen-dialog" @update:visible="(v: boolean) => !v && closeGenerate()">
      <form v-if="!gen.result" class="stack" @submit.prevent="generate">
        <div class="small muted">Every chosen store gets <b>1 store manager and 2 cashiers</b>. Each click makes new accounts, numbered after the ones that exist.</div>
        <div class="field">
          <label>Stores <span class="muted small">({{ gen.storeIds.length }} of {{ app.stores.length }})</span></label>
          <MultiSelect v-model="gen.storeIds" :options="app.stores" option-label="name" option-value="id" filter display="chip" :max-selected-labels="6" placeholder="Choose stores" data-test="gen-stores">
            <template #option="{ option }"><b>{{ option.code }}</b>&nbsp;{{ option.name }}</template>
          </MultiSelect>
          <div class="row" style="gap: 12px"><a href="#" class="small" @click.prevent="gen.storeIds = app.stores.map((x) => x.id)">All stores</a><a href="#" class="small" @click.prevent="gen.storeIds = []">None</a></div>
        </div>
        <div class="field">
          <label for="gen-domain">Email domain</label>
          <InputText id="gen-domain" v-model="gen.domain" :placeholder="myDomain" data-test="gen-domain" />
          <div class="small muted">Logins look like <code>{{ (app.stores[0]?.code ?? 'b001').toLowerCase() }}.manager1@{{ gen.domain.trim() || myDomain }}</code> and <code>…cashier1@…</code>. Empty = {{ myDomain }}.</div>
        </div>
        <div class="row" style="gap: 12px; flex-wrap: wrap">
          <div class="field" style="flex: 1; min-width: 220px">
            <label for="gen-mp">Password for managers *</label>
            <Password v-model="gen.managerPassword" input-id="gen-mp" :feedback="false" toggle-mask fluid autocomplete="new-password" data-test="gen-mp" />
          </div>
          <div class="field" style="flex: 1; min-width: 220px">
            <label for="gen-cp">Password for cashiers *</label>
            <Password v-model="gen.cashierPassword" input-id="gen-cp" :feedback="false" toggle-mask fluid autocomplete="new-password" data-test="gen-cp" />
          </div>
        </div>
        <div class="small" :class="genReady || (!gen.managerPassword && !gen.cashierPassword) ? 'muted' : 'err'">
          At least 8 characters each, and different for managers and cashiers. Staff can change it later.
        </div>
        <div class="row" style="justify-content: space-between; align-items: center">
          <span data-test="gen-count"><b>{{ genStores }}</b> store(s) × 3 = <b>{{ genStores * 3 }}</b> new users</span>
          <span class="row" style="gap: 8px"><Button label="Cancel" severity="secondary" text type="button" @click="closeGenerate" /><Button type="submit" label="Generate" icon="pi pi-check" :loading="gen.saving" :disabled="!genReady || !gen.storeIds.length" data-test="gen-go" /></span>
        </div>
      </form>
      <div v-else class="stack" data-test="gen-result">
        <div><i class="pi pi-check-circle" style="color: var(--p-green-500)" /> <b>{{ gen.result.users.length }}</b> users made in <b>{{ gen.result.stores }}</b> store(s). The Excel file with their logins and passwords has downloaded.</div>
        <DataTable :value="gen.result.users" size="small" scrollable scroll-height="300px">
          <Column field="storeCode" header="Store" />
          <Column header="Role"><template #body="{ data }">{{ ROLE_LABEL[data.role as Role] }}</template></Column>
          <Column field="email" header="Email (login)" />
        </DataTable>
        <div class="small muted">Passwords are not kept: download the file again now if you need it, then hand each login out once.</div>
        <div class="row" style="justify-content: flex-end; gap: 8px"><Button label="Download again" icon="pi pi-download" severity="secondary" outlined data-test="gen-download" @click="downloadGenerated" /><Button label="Done" icon="pi pi-check" @click="closeGenerate" /></div>
      </div>
    </Dialog>
  </div>
</template>

<style scoped>
.pin-tag { margin-left: 6px; font-size: 11px; padding: 1px 6px; }
.pin-in { letter-spacing: 6px; }
.perm { gap: 8px; margin: 3px 0; font-size: 14px; }
.stack { display: flex; flex-direction: column; gap: 14px; }
.err { color: var(--p-red-500); }
</style>
