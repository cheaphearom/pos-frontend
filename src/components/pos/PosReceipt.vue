<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/** Receipt layout for screen and 80mm thermal printers. Works for server receipts and offline ones. */
import { localName } from '@/i18n';
import { dateTime, humanize, money, orderTypeLabel, qty } from '@/utils/format';
import { optionsText } from '@/utils/modifiers';
import { formatKhr, usdToKhrUp } from '@shared/cash';

/** copyLabel: e.g. "CASHIER COPY", printed at the top of a copy kept by the store */
const props = defineProps<{ sale: any; currency: string; copyLabel?: string }>();
const m = (v: any) => money(v, props.currency);
/** Riel rate printed on the receipt: the one used for riel cash, else the store's */
const khrRate = (sale: any): number | null => Number(sale.payments?.find((p: any) => p.currency === 'KHR')?.rate ?? sale.store?.khrRate ?? 0) || null;
/** Labels in Khmer and English (tax rule: Khmer wording on receipts; item names may stay English) */
const L: Record<string, [string, string]> = {
  receipt: ['លេខវិក្កយបត្រ', 'Receipt'], date: ['កាលបរិច្ឆេទ', 'Date'], cashier: ['អ្នកគិតលុយ', 'Cashier'], member: ['សមាជិក', 'Member'],
  order: ['លេខកម្ម៉ង់', 'Order'], subtotal: ['សរុបរង', 'Subtotal'], discount: ['បញ្ចុះតម្លៃ', 'Discount'], tax: ['អាករ', 'Tax'],
  total: ['សរុប', 'TOTAL'], riel: ['សរុបជារៀល', 'Total in riel'], change: ['ប្រាក់អាប់', 'Change'], cash: ['សាច់ប្រាក់', 'Cash'],
  points: ['ពិន្ទុ', 'Points'], earned: ['ពិន្ទុទទួលបាន', 'Points earned'], rate: ['អត្រាប្តូរប្រាក់', 'Rate'], tel: ['ទូរស័ព្ទ', 'Tel'],
  thanks: ['សូមអរគុណ', 'Thank you! Please come again.'], vat: ['លេខអត្តសញ្ញាណកម្ម អតប', 'VAT TIN'],
};
/** Header address: the patent address, else the store address. The store's own address prints at the bottom when it differs. */
const headAddress = (st: any) => st?.receiptAddress || st?.address || '';
const footAddress = (st: any) => (st?.receiptAddress && st?.address && st.address !== st.receiptAddress ? st.address : '');
const changeText = (sale: any) => (Number(sale.changeKhr) ? [Number(sale.changeUsd) ? m(sale.changeUsd) : '', formatKhr(Number(sale.changeKhr))].filter(Boolean).join(' + ') : m(sale.changeDue));
</script>

<template>
  <div class="pr">
    <div v-if="copyLabel" class="copy-label">*** {{ copyLabel }} ***</div>
    <div class="c head" data-test="receipt-head">
      <div v-if="sale.store?.receiptCompanyKm" class="co km">{{ sale.store.receiptCompanyKm }}</div>
      <div v-if="sale.store?.receiptCompany" class="co">{{ sale.store.receiptCompany }}</div>
      <div v-if="!sale.store?.receiptCompany && !sale.store?.receiptCompanyKm" class="store">{{ sale.store?.name }}</div>
      <div v-if="sale.store?.vatTin" class="vat" data-test="receipt-vat"><span class="km">{{ L.vat[0] }}</span> {{ L.vat[1] }}: {{ sale.store.vatTin }}</div>
      <div v-if="headAddress(sale.store)" class="addr">{{ headAddress(sale.store) }}</div>
      <div v-if="sale.store?.receiptCompany || sale.store?.receiptCompanyKm" class="branch">{{ sale.store?.name }}</div>
      <div v-if="sale.store?.phone && !footAddress(sale.store)"><span class="km">{{ L.tel[0] }}</span> {{ L.tel[1] }} {{ sale.store.phone }}</div>
    </div>
    <div class="sep" />
    <div v-if="sale.queueNo" class="queue">
      <div><span class="km">{{ L.order[0] }}</span> {{ L.order[1] }}</div><b>{{ sale.queueNo }}</b>
      <div v-if="sale.partner">Delivery · {{ sale.partner.code }}</div>
      <div v-else-if="sale.orderType && sale.orderType !== 'RETAIL'">{{ orderTypeLabel(sale.orderType, sale.tableNo) }}</div>
    </div>
    <div v-if="sale.orderCode" class="row2"><span>Order ticket</span><b>#{{ sale.orderCode }}</b></div>
    <div class="row2"><span><span class="km">{{ L.receipt[0] }}</span> {{ L.receipt[1] }}</span><b>{{ sale.receiptNo }}</b></div>
    <div class="row2"><span><span class="km">{{ L.date[0] }}</span> {{ L.date[1] }}</span><span>{{ dateTime(sale.createdAt) }}</span></div>
    <div class="row2"><span><span class="km">{{ L.cashier[0] }}</span> {{ L.cashier[1] }}</span><span>{{ sale.cashier?.fullName }}</span></div>
    <div v-if="sale.customer" class="row2"><span><span class="km">{{ L.member[0] }}</span> {{ L.member[1] }}</span><span>{{ sale.customer.name }}</span></div>
    <div v-if="sale.partner" class="row2" data-test="receipt-partner"><span>{{ sale.partner.name }}</span><b>#{{ sale.partnerOrderNo }}</b></div>
    <div class="sep" />
    <div v-for="(i, n) in sale.items" :key="n" class="item">
      <div class="row2"><span>{{ localName(i) }}</span><span>{{ m(i.lineTotal) }}</span></div>
      <div class="sub">{{ qty(i.quantity) }} × {{ m(i.unitPrice) }}<template v-if="Number(i.discount)"> &nbsp;disc −{{ m(i.discount) }}</template></div>
      <div v-if="i.modifiers?.length" class="sub">{{ optionsText(i.modifiers, true) }}</div>
      <div v-if="i.note" class="sub">“{{ i.note }}”</div>
      <div v-if="i.promotion?.name" class="sub">★ {{ i.promotion.name }}</div>
      <div v-if="i.pointsRedeemed" class="sub" data-test="receipt-points-item">Paid with {{ i.pointsRedeemed }} points</div>
    </div>
    <div class="sep" />
    <div class="row2"><span><span class="km">{{ L.subtotal[0] }}</span> {{ L.subtotal[1] }}</span><span>{{ m(sale.subtotal) }}</span></div>
    <div v-if="Number(sale.discountTotal)" class="row2"><span><span class="km">{{ L.discount[0] }}</span> {{ L.discount[1] }}</span><span>−{{ m(sale.discountTotal) }}</span></div>
    <div v-if="sale.couponName" class="sub">incl. coupon {{ sale.couponName }} −{{ m(sale.couponDiscount) }}</div>
    <div class="row2"><span><span class="km">{{ L.tax[0] }}</span> {{ L.tax[1] }}</span><span>{{ m(sale.taxTotal) }}</span></div>
    <div class="row2 total"><span><span class="km">{{ L.total[0] }}</span> {{ L.total[1] }}</span><span>{{ m(sale.total) }}</span></div>
    <div v-if="sale.pointsRedeemed" class="row2"><span>Points ({{ sale.pointsRedeemed }})</span><span>−{{ m(sale.pointsDiscount) }}</span></div>
    <div v-if="khrRate(sale)" class="row2"><span><span class="km">{{ L.riel[0] }}</span> {{ L.riel[1] }}</span><span>{{ formatKhr(usdToKhrUp(Number(sale.amountDue ?? sale.total), khrRate(sale)!)) }}</span></div>
    <div v-for="(p, n) in sale.payments" :key="'p' + n" class="row2"><span>{{ p.currency === 'KHR' ? `Cash ${formatKhr(Number(p.tendered))}` : humanize(p.method) }}</span><span>{{ m(p.amount) }}</span></div>
    <div v-if="Number(sale.changeDue)" class="row2"><span><span class="km">{{ L.change[0] }}</span> {{ L.change[1] }}</span><span>{{ changeText(sale) }}</span></div>
    <div v-if="khrRate(sale)" class="sub"><span class="km">{{ L.rate[0] }}</span> Rate {{ khrRate(sale)!.toLocaleString() }} riel = $1</div>
    <div v-if="sale.pointsEarned" class="row2"><span><span class="km">{{ L.earned[0] }}</span> {{ L.earned[1] }}</span><span>+{{ sale.pointsEarned }}</span></div>
    <div class="sep" />
    <div v-if="sale.offline" class="c small">Saved offline · will sync automatically</div>
    <div v-if="footAddress(sale.store)" class="c small" data-test="receipt-branch">{{ footAddress(sale.store) }}<template v-if="sale.store?.phone"> · <span class="km">{{ L.tel[0] }}</span> {{ sale.store.phone }}</template></div>
    <div class="c"><span class="km">{{ L.thanks[0] }}</span> {{ L.thanks[1] }}</div>
  </div>
</template>

<style scoped>
.pr { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12.5px; line-height: 1.45; color: var(--text); max-width: 320px; margin: 0 auto; }
.c { text-align: center; }
.km { font-family: 'Kantumruy Pro', 'Noto Sans Khmer', 'Khmer OS', 'Khmer UI', 'Leelawadee UI', sans-serif; }
.head { display: flex; flex-direction: column; align-items: center; gap: 1px; }
.co { font-weight: 700; font-size: 14px; line-height: 1.3; }
.vat, .addr, .branch { font-size: 11.5px; }
.branch { font-weight: 600; }
.copy-label { text-align: center; font-weight: 900; letter-spacing: .06em; border: 1px solid currentColor; padding: 2px 0; margin-bottom: 6px; }
.store { font-weight: 700; font-size: 15px; }
.sep { border-top: 1px dashed currentColor; opacity: .5; margin: 6px 0; }
.row2 { display: flex; justify-content: space-between; gap: 10px; }
.row2 > :last-child { text-align: right; white-space: nowrap; }
.sub { opacity: .7; font-size: 11.5px; }
.queue { text-align: center; border: 2px solid currentColor; border-radius: 8px; padding: 4px; margin-bottom: 6px; }
.queue b { font-size: 30px; display: block; line-height: 1.1; }
.total { font-weight: 800; font-size: 15px; margin: 4px 0; }
.small { font-size: 11px; }
</style>
