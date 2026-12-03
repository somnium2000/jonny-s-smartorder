import {
  PUBLIC_MENU_CART_STORAGE_KEY,
  PUBLIC_MENU_ORDER_TYPES,
  PUBLIC_MENU_STORAGE_KEY
} from '../types/publicMenuTypes.js';
import { restoreCartItems } from './publicMenuCartItems.js';

const DRAFT_KEY = 'public-menu-draft-v2';
const ACCOUNT_PREFIX = 'public-menu-order-v1:';
const DEVICE_KEY = 'public-menu-device-v1';
const DRAFT_VERSION = 2;
const ORDER_VERSION = 1;
const DRAFT_LIMIT = 256 * 1024;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const ORDER_TYPES = new Set(Object.values(PUBLIC_MENU_ORDER_TYPES));
const PAYMENT_METHODS = new Set(['', 'caja', 'transferencia']);
const ITEM_TYPES = new Set(['PRODUCTO', 'RECETA']);

export const GUEST_IDENTITY = Object.freeze({ draftOwner: 'guest', accountKey: null });
export const ISOLATED_IDENTITY = Object.freeze({ draftOwner: null, accountKey: null });

const isPositiveInt = (value) => Number.isSafeInteger(value) && value > 0;
const isGeneration = (value) => Number.isSafeInteger(value) && value >= 0;
const isMoney = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isExtraId = (value) => typeof value === 'string' && /^[a-z0-9:_-]{1,120}$/i.test(value);
const uniqueIds = (values, field) => new Set(values.map((value) => value[field])).size === values.length;

const hashIdentity = async (value) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

export const resolvePublicMenuIdentity = async (customerId, sessionId) => {
  if (!isPositiveInt(customerId) || !sessionId || !navigator.locks || !globalThis.crypto?.subtle) {
    return ISOLATED_IDENTITY;
  }

  try {
    // Una semilla local permite reencontrar la cuenta tras iniciar sesión de nuevo.
    const seed = await navigator.locks.request(DEVICE_KEY, () => {
      const current = localStorage.getItem(DEVICE_KEY);
      if (current !== null) return UUID.test(current) ? current : null;
      const created = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, created);
      return created;
    });
    if (!seed) return ISOLATED_IDENTITY;

    const [account, draftOwner] = await Promise.all([
      hashIdentity(JSON.stringify(['account', seed, customerId])),
      hashIdentity(JSON.stringify(['draft', seed, customerId, sessionId]))
    ]);
    return { accountKey: ACCOUNT_PREFIX + account, draftOwner };
  } catch {
    return ISOLATED_IDENTITY;
  }
};

const snapshotLine = (line) => ({
  id_detalle_menu: line.id_detalle_menu,
  tipo_item: line.tipo_item,
  id_item_origen: line.id_item_origen,
  cantidad: line.cantidad,
  precio_unitario: line.precio_unitario,
  extras: line.extras.map(({ id_extra, precio_adicional }) => ({ id_extra, precio_adicional })),
  salsas_por_unidad: line.salsas_por_unidad.map(({ id_salsa, cantidad }) => ({ id_salsa, cantidad }))
});

const isCartLine = (line) =>
  line &&
  isPositiveInt(line.id_detalle_menu) &&
  ITEM_TYPES.has(line.tipo_item) &&
  (line.id_item_origen === null || isPositiveInt(line.id_item_origen)) &&
  isPositiveInt(line.cantidad) &&
  isMoney(line.precio_unitario) &&
  isMoney(line.precio_unitario * line.cantidad) &&
  Array.isArray(line.extras) &&
  line.extras.every((extra) => extra && isExtraId(extra.id_extra) && isMoney(extra.precio_adicional)) &&
  uniqueIds(line.extras, 'id_extra') &&
  Array.isArray(line.salsas_por_unidad) &&
  line.salsas_por_unidad.every((sauce) => sauce && isPositiveInt(sauce.id_salsa) && isPositiveInt(sauce.cantidad)) &&
  uniqueIds(line.salsas_por_unidad, 'id_salsa');

const readDraft = () => {
  const raw = sessionStorage.getItem(DRAFT_KEY);
  return raw && raw.length <= DRAFT_LIMIT ? JSON.parse(raw) : null;
};

export const loadPublicMenuSnapshot = ({ draftOwner, generation, adoptGuest }) => {
  if (!draftOwner) return null;
  try {
    const draft = readDraft();
    if (draft?.version !== DRAFT_VERSION) return null;
    const sameSession = draft.owner === draftOwner && draft.generation === generation;
    const fromGuest = adoptGuest && draft.owner === GUEST_IDENTITY.draftOwner && draft.generation === 0;
    if (!sameSession && !fromGuest) return null;
    if (!isPositiveInt(draft.branchId) || (draft.orderType !== null && !ORDER_TYPES.has(draft.orderType))) return null;
    if (!PAYMENT_METHODS.has(draft.payment) || (draft.orderType !== 'pickup' && draft.payment)) return null;
    if (!Array.isArray(draft.lines) || !draft.lines.every(isCartLine) || (!draft.orderType && draft.lines.length)) return null;
    return {
      selectedBranch: { id: draft.branchId },
      orderType: draft.orderType,
      pickupPaymentMethod: draft.payment,
      cartItems: restoreCartItems(draft.lines.map(snapshotLine)),
      omittedNotes: draft.omittedNotes === true,
      adoptedGuest: fromGuest
    };
  } catch {
    return null;
  }
};

export const savePublicMenuSnapshot = (draftOwner, generation, state) => {
  if (!draftOwner) return;
  try {
    const branchId = Number(state.selectedBranch?.id);
    if (!isPositiveInt(branchId) || (state.orderType !== null && !ORDER_TYPES.has(state.orderType))) {
      clearPublicMenuSnapshot(draftOwner);
      return;
    }
    const lines = state.cartItems.map(snapshotLine);
    const payment = state.orderType === 'pickup' ? state.pickupPaymentMethod : '';
    const snapshot = JSON.stringify({
      version: DRAFT_VERSION,
      owner: draftOwner,
      generation,
      branchId,
      orderType: state.orderType,
      payment,
      lines,
      omittedNotes: state.omittedNotes || state.cartItems.some((line) => Boolean(line.nota))
    });
    if (lines.every(isCartLine) && PAYMENT_METHODS.has(payment) && snapshot.length <= DRAFT_LIMIT) {
      sessionStorage.setItem(DRAFT_KEY, snapshot);
    } else {
      clearPublicMenuSnapshot(draftOwner);
    }
  } catch {
    // El carrito puede seguir en memoria; el envío tiene su propia reserva obligatoria.
  }
};

export const clearPublicMenuSnapshot = (draftOwner) => {
  if (!draftOwner) return;
  try {
    if (readDraft()?.owner === draftOwner) sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // El snapshot inválido no se hidrata.
  }
};

export const discardLegacyPublicMenuStorage = () => {
  try {
    localStorage.removeItem(PUBLIC_MENU_CART_STORAGE_KEY);
    localStorage.removeItem(PUBLIC_MENU_STORAGE_KEY);
  } catch {
    // No se hidratan carritos del formato anterior.
  }
};

const emptyJournal = () => ({ generation: 0, rejectedAttempts: 0, pending: null, blocked: false });
const blockedJournal = () => ({ ...emptyJournal(), blocked: true });

export const readOrderJournal = (accountKey) => {
  if (!accountKey) return emptyJournal();
  try {
    const raw = localStorage.getItem(accountKey);
    if (raw === null) return emptyJournal();
    if (raw.length > 2048) return blockedJournal();
    const journal = JSON.parse(raw);
    if (journal?.version !== ORDER_VERSION || !isGeneration(journal.generation)) return blockedJournal();
    const rejectedAttempts = journal.rejectedAttempts === undefined ? 0 : journal.rejectedAttempts;
    if (!isGeneration(rejectedAttempts)) return blockedJournal();
    const state = { ...emptyJournal(), generation: journal.generation, rejectedAttempts };
    if (journal.pending === null) return state;
    const { key, branchId, orderType } = journal.pending ?? {};
    if (typeof key !== 'string' || !key.startsWith('pm-') || !UUID.test(key.slice(3)) ||
        !isPositiveInt(branchId) || !ORDER_TYPES.has(orderType)) {
      return blockedJournal();
    }
    return { ...state, pending: { key, branchId, orderType } };
  } catch {
    return blockedJournal();
  }
};

export const writeOrderJournal = (accountKey, { generation, rejectedAttempts, pending }) => {
  if (!isGeneration(generation) || !isGeneration(rejectedAttempts)) return false;
  try {
    localStorage.setItem(accountKey, JSON.stringify({ version: ORDER_VERSION, generation, rejectedAttempts, pending }));
    return true;
  } catch {
    return false;
  }
};
