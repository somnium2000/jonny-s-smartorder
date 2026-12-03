import { createPublicMenuInitialState } from './publicMenuInitialState.js';
import { PUBLIC_MENU_ACTIONS, publicMenuFlowReducer } from './publicMenuFlowReducer.js';
import { isDefinitivePublicOrderRejection } from '../utils/publicMenuApiError.js';
import {
  clearPublicMenuSnapshot,
  discardLegacyPublicMenuStorage,
  loadPublicMenuSnapshot,
  readOrderJournal,
  savePublicMenuSnapshot,
  writeOrderJournal
} from '../utils/publicMenuStorage.js';

const LOCAL_ORDER_JOURNAL_EVENT = 'public-menu:order-journal';
const AUTH_SESSION_HINT = 'smartorder_auth_session_hint';

const draftChanged = (before, after) =>
  before.selectedBranch?.id !== after.selectedBranch?.id ||
  before.orderType !== after.orderType ||
  before.pickupPaymentMethod !== after.pickupPaymentMethod ||
  before.cartItems !== after.cartItems ||
  before.omittedNotes !== after.omittedNotes;

export const createPublicMenuFlowSession = ({ identity, isPreview }) => {
  const { accountKey, draftOwner } = identity;
  const orderJournal = readOrderJournal(accountKey);
  const snapshot = loadPublicMenuSnapshot({
    draftOwner,
    generation: orderJournal.generation,
    adoptGuest: Boolean(accountKey && !orderJournal.pending && !orderJournal.blocked)
  });
  const { adoptedGuest, ...draft } = snapshot || {};
  let state = { ...createPublicMenuInitialState(), ...draft, orderJournal };
  let active = false;
  let undispatched = null;
  const listeners = new Set();

  const publish = (next, saveDraft = false) => {
    if (next === state) return state;
    state = next;
    if (saveDraft) savePublicMenuSnapshot(draftOwner, state.orderJournal.generation, state);
    listeners.forEach((listener) => listener());
    return state;
  };

  const dispatch = (type, payload) => {
    if (!active) return state;
    const next = publicMenuFlowReducer(state, { type, payload });
    return publish(next, draftChanged(state, next));
  };

  const syncJournal = () => {
    const journal = readOrderJournal(accountKey);
    if (!active || !accountKey) return journal;
    const previous = state.orderJournal;
    if (previous.generation === journal.generation &&
        previous.rejectedAttempts === journal.rejectedAttempts &&
        previous.pending?.key === journal.pending?.key &&
        previous.blocked === journal.blocked) return previous;

    if (!journal.blocked && journal.generation !== previous.generation) {
      publish({
        ...state,
        cartItems: [],
        omittedNotes: false,
        cartRevision: state.cartRevision + 1,
        orderJournal: journal
      }, true);
    } else {
      publish({ ...state, orderJournal: journal });
    }
    return journal;
  };

  const resetDraft = () => {
    clearPublicMenuSnapshot(draftOwner);
    return dispatch(PUBLIC_MENU_ACTIONS.RESET_FLOW);
  };

  const notifyJournal = () => {
    syncJournal();
    window.dispatchEvent(new CustomEvent(LOCAL_ORDER_JOURNAL_EVENT, { detail: accountKey }));
  };

  const reserveOrder = async (expected) => {
    if (!accountKey || !active) return { status: 'blocked' };
    try {
      return await navigator.locks.request(accountKey, () => {
        const journal = syncJournal();
        if (!active || journal.blocked) return { status: 'blocked' };
        if (journal.pending) return { status: 'pending' };
        if (state.omittedNotes) return { status: 'review-notes' };
        if (!state.selectedBranch?.id || !state.orderType || !state.cartItems.length ||
            journal.rejectedAttempts !== expected.orderJournal.rejectedAttempts ||
            state.cartRevision !== expected.cartRevision ||
            state.cartItems !== expected.cartItems ||
            state.pickupPaymentMethod !== expected.pickupPaymentMethod) return { status: 'changed' };

        const attempt = {
          key: 'pm-' + crypto.randomUUID(),
          branchId: Number(state.selectedBranch.id),
          orderType: state.orderType
        };
        if (!writeOrderJournal(accountKey, { ...journal, pending: attempt })) return { status: 'blocked' };
        undispatched = attempt;
        notifyJournal();
        return { status: 'reserved', attempt };
      });
    } catch {
      return { status: 'blocked' };
    }
  };

  const settleOrder = async (attempt, registered) => {
    try {
      return await navigator.locks.request(accountKey, () => {
        const journal = readOrderJournal(accountKey);
        if (journal.blocked || !journal.pending ||
            journal.pending.key !== attempt.key || journal.pending.branchId !== attempt.branchId) {
          syncJournal();
          return false;
        }
        // Un pedido registrado invalida el borrador. Cerrar un intento sin pedido conserva el carrito editable.
        const next = registered
          ? { ...journal, generation: journal.generation + 1, pending: null }
          : { ...journal, rejectedAttempts: journal.rejectedAttempts + 1, pending: null };
        if (!writeOrderJournal(accountKey, next)) return false;
        notifyJournal();
        return true;
      });
    } catch {
      return false;
    }
  };

  const beginOrderDispatch = (attempt) => {
    if (!active || undispatched !== attempt || syncJournal().pending?.key !== attempt.key) return false;
    undispatched = null;
    return true;
  };

  const releaseUndispatchedOrder = (attempt) => {
    if (undispatched !== attempt) return false;
    undispatched = null;
    return settleOrder(attempt, false);
  };

  const connect = () => {
    active = true;
    if (!isPreview) discardLegacyPublicMenuStorage();
    if (adoptedGuest) savePublicMenuSnapshot(draftOwner, state.orderJournal.generation, state);
    if (accountKey) syncJournal();
    const onStorage = (event) => {
      if (accountKey && (event.key === accountKey || event.key === null)) syncJournal();
      if (accountKey && event.key === AUTH_SESSION_HINT && event.newValue === null) {
        window.dispatchEvent(new CustomEvent('auth:logout'));
      }
    };
    const onLocalJournal = (event) => {
      if (accountKey && event.detail === accountKey) syncJournal();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(LOCAL_ORDER_JOURNAL_EVENT, onLocalJournal);
    window.addEventListener('auth:logout', resetDraft);
    return () => {
      active = false;
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(LOCAL_ORDER_JOURNAL_EVENT, onLocalJournal);
      window.removeEventListener('auth:logout', resetDraft);
    };
  };

  return {
    connect,
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    actions: {
      selectBranch: (branch) => dispatch(PUBLIC_MENU_ACTIONS.SELECT_BRANCH, branch),
      selectOrderType: (type) => dispatch(PUBLIC_MENU_ACTIONS.SELECT_ORDER_TYPE, type),
      setDineInTable: (table) => dispatch(PUBLIC_MENU_ACTIONS.SET_DINE_IN_TABLE, table),
      setPickupPaymentMethod: (method) => dispatch(PUBLIC_MENU_ACTIONS.SET_PICKUP_PAYMENT_METHOD, method),
      selectMenu: (menu) => dispatch(PUBLIC_MENU_ACTIONS.SELECT_MENU, menu),
      updateCart: (revision, update) => dispatch(PUBLIC_MENU_ACTIONS.UPDATE_CART, { revision, update }),
      acknowledgeOmittedNotes: () => dispatch(PUBLIC_MENU_ACTIONS.ACKNOWLEDGE_OMITTED_NOTES),
      resetFlow: resetDraft,
      pushToast: (toast) => dispatch(PUBLIC_MENU_ACTIONS.PUSH_TOAST, toast),
      dismissToast: (id) => dispatch(PUBLIC_MENU_ACTIONS.DISMISS_TOAST, id),
      openConfirm: (payload) => dispatch(PUBLIC_MENU_ACTIONS.OPEN_CONFIRM, payload),
      closeConfirm: () => dispatch(PUBLIC_MENU_ACTIONS.CLOSE_CONFIRM),
      reserveOrder,
      beginOrderDispatch,
      releaseUndispatchedOrder,
      completeOrder: (attempt) => settleOrder(attempt, true),
      completeClosedOrder: (attempt) => settleOrder(attempt, false),
      releaseRejectedOrder: (attempt, error) =>
        isDefinitivePublicOrderRejection(error) && settleOrder(attempt, false),
      checkOrderJournal: syncJournal,
      getState: () => state,
      isActive: () => active
    }
  };
};
