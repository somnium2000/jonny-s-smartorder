import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import CartSheet from '../components/catalog/CartSheet';
import AuthRequiredModal from '../components/feedback/AuthRequiredModal';
import ConfirmModal from '../components/feedback/ConfirmModal';
import OrderSuccessModal from '../components/feedback/OrderSuccessModal';
import PremiumCatalogHeader from '../components/catalog/PremiumCatalogHeader';
import PremiumHero from '../components/catalog/PremiumHero';
import JonnyExperienceSection from '../components/catalog/JonnyExperienceSection';
import PremiumProductSection from '../components/catalog/PremiumProductSection';
import PremiumStickyCart from '../components/catalog/PremiumStickyCart';
import ProductDetailSheet from '../components/catalog/ProductDetailSheet';
import StateBlock from '../components/feedback/StateBlock';
import { publicMenuBootstrapService } from '../services/publicMenuBootstrapService';
import { useAuth } from '../../../hooks/useAuth';
import { useBranches } from '../hooks/useBranches';
import { useCatalogProducts } from '../hooks/useCatalogProducts';
import { usePublicMenuCart } from '../hooks/usePublicMenuCart';
import { isRegisteredPublicOrder, usePublicOrderRecovery } from '../hooks/usePublicOrderRecovery';
import { reconcileCartItems } from '../utils/publicMenuCartItems';
import { usePublicMenuFlow } from '../hooks/usePublicMenuFlow';
import { getPublicMenuPathByStep } from '../routes/flowSteps';
import {
  PUBLIC_MENU_ORDER_TYPE_OPTIONS,
  PUBLIC_MENU_ORDER_TYPES,
  PUBLIC_MENU_STEPS
} from '../types/publicMenuTypes';
import { isPublicMenuAuthError, toPublicMenuUiErrorMessage } from '../utils/publicMenuApiError';
import { requiresItemConfiguration } from '../utils/publicMenuItemConfig';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import useOrderSuccessSound from '../hooks/useOrderSuccessSound';
import { formatPublicMenuCategoryLabel } from '../utils/publicMenuCategoryLabels';
import { resolveInventarioImageUrl } from '../../../utils/inventarioImagenes';
import jonnysLogo from '../../../assets/images/logo-sin-fondo.png';

const getOrderTypeLabel = (orderTypeId) =>
  PUBLIC_MENU_ORDER_TYPE_OPTIONS.find((option) => option.id === orderTypeId)?.title || 'Pedido';

const HERO_AUTOPLAY_MS = 5000;
const HERO_CONFIG_GLOBAL_BRANCH_KEY = '0';
const CLOSED_HOURS_DISMISS_STORAGE_KEY = 'pm_closed_hours_dismissed_branches';
const ENTRY_SETUP_DISMISS_STORAGE_KEY = 'pm_entry_setup_dismissed';
const ENTRY_SETUP_DISMISS_AT_STORAGE_KEY = 'pm_entry_setup_dismissed_at';
const ENTRY_SETUP_REPROMPT_TTL_MS = 90 * 60 * 1000;
const EMPTY_HERO_CONTACT_PHONES = Object.freeze({
  primary: '',
  secondary: '',
  whatsapp: ''
});
const FALLBACK_TOP_NAV_CATEGORIES = Object.freeze([
  'Tacos de Birria',
  'Hamburguesas',
  'Cervezas',
  'Refrescos / Agua',
  'Hot Dogs',
  'Alitas y Tenders',
  'Jugos naturales',
  'Snacks',
  'Helados'
]);

const loadDismissedClosedHoursBranches = () => {
  if (typeof window === 'undefined') return {};

  try {
    const raw = window.sessionStorage.getItem(CLOSED_HOURS_DISMISS_STORAGE_KEY);
    if (!raw) return {};

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return {};

    return parsed.reduce((acc, value) => {
      const id = Number.parseInt(String(value ?? '').trim(), 10);
      if (Number.isInteger(id) && id > 0) {
        acc[String(id)] = true;
      }
      return acc;
    }, {});
  } catch {
    return {};
  }
};

const loadEntrySetupDismissed = () => {
  if (typeof window === 'undefined') return false;

  try {
    const now = Date.now();
    const dismissedAtRaw = window.localStorage.getItem(ENTRY_SETUP_DISMISS_AT_STORAGE_KEY);
    const dismissedAt = Number.parseInt(String(dismissedAtRaw || '').trim(), 10);
    if (Number.isInteger(dismissedAt) && dismissedAt > 0) {
      if (now - dismissedAt < ENTRY_SETUP_REPROMPT_TTL_MS) return true;
      window.localStorage.removeItem(ENTRY_SETUP_DISMISS_AT_STORAGE_KEY);
      window.sessionStorage.removeItem(ENTRY_SETUP_DISMISS_STORAGE_KEY);
      return false;
    }

    // Compatibilidad con la version anterior que solo usaba sessionStorage.
    if (window.sessionStorage.getItem(ENTRY_SETUP_DISMISS_STORAGE_KEY) === '1') {
      window.localStorage.setItem(ENTRY_SETUP_DISMISS_AT_STORAGE_KEY, String(now));
      return true;
    }

    return false;
  } catch {
    return false;
  }
};

const saveEntrySetupDismissed = () => {
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.setItem(ENTRY_SETUP_DISMISS_AT_STORAGE_KEY, String(Date.now()));
    window.sessionStorage.setItem(ENTRY_SETUP_DISMISS_STORAGE_KEY, '1');
  } catch {
    // Silencioso: si sessionStorage falla, no bloqueamos el flujo.
  }
};

const normalizeHeroContactPhones = (value) => {
  if (!value || typeof value !== 'object') return { ...EMPTY_HERO_CONTACT_PHONES };
  return {
    primary: String(value.primary || value.telefono_principal || value.phone_primary || '').trim(),
    secondary: String(value.secondary || value.telefono_secundario || value.phone_secondary || '').trim(),
    whatsapp: String(value.whatsapp || value.telefono_whatsapp || '').trim()
  };
};

const normalizeHeroCarouselConfig = (value) => {
  if (!value || typeof value !== 'object') {
    return { byBranch: {}, customByBranch: {}, contactPhones: { ...EMPTY_HERO_CONTACT_PHONES } };
  }
  return {
    byBranch: value.byBranch && typeof value.byBranch === 'object' ? value.byBranch : {},
    customByBranch:
      value.customByBranch && typeof value.customByBranch === 'object'
        ? value.customByBranch
        : {},
    contactPhones: normalizeHeroContactPhones(value.contactPhones)
  };
};

const toBranchKey = (branchId) => {
  const parsed = Number.parseInt(String(branchId ?? '').trim(), 10);
  if (!Number.isInteger(parsed) || parsed < 0) return HERO_CONFIG_GLOBAL_BRANCH_KEY;
  return String(parsed);
};

const toPositiveUniqueIds = (values = []) => {
  const source = Array.isArray(values) ? values : [];
  const seen = new Set();
  const normalized = [];

  source.forEach((value) => {
    const parsed = Number.parseInt(String(value ?? '').trim(), 10);
    if (!Number.isInteger(parsed) || parsed <= 0 || seen.has(parsed)) return;
    seen.add(parsed);
    normalized.push(parsed);
  });

  return normalized.slice(0, 6);
};

const toCustomSlides = (rows = []) =>
  (Array.isArray(rows) ? rows : [])
    .map((row, index) => ({
      id: String(row?.id || `custom-${index}`),
      imageUrl: resolveInventarioImageUrl(String(row?.imageUrl || '').trim()),
      title: String(row?.title || '').trim()
    }))
    .filter((row) => Boolean(row.imageUrl))
    .slice(0, 6);

const resolveHeroSelectionByBranch = (config, branchId) => {
  const branchKey = toBranchKey(branchId);
  const ids = config?.byBranch?.[branchKey] ?? config?.byBranch?.[HERO_CONFIG_GLOBAL_BRANCH_KEY];
  return toPositiveUniqueIds(ids);
};

const resolveHeroCustomByBranch = (config, branchId) => {
  const branchKey = toBranchKey(branchId);
  const rows =
    config?.customByBranch?.[branchKey] ?? config?.customByBranch?.[HERO_CONFIG_GLOBAL_BRANCH_KEY];
  return toCustomSlides(rows);
};

const getGreetingName = (user) => {
  const candidates = [
    user?.nombre_completo_cliente,
    user?.nombre_cliente,
    user?.cliente?.nombre_completo,
    user?.cliente?.nombre,
    user?.nombre_completo,
    user?.nombre,
    user?.nombres,
    user?.nombre_usuario,
    user?.email,
    user?.correo
  ];

  const rawName = candidates
    .map((value) => String(value || '').trim())
    .find(Boolean);

  if (!rawName) return '';
  return rawName.includes('@') ? rawName.split('@')[0] : rawName.split(/\s+/)[0];
};

const normalizeOrderFormText = (value, maxLength = 240) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, maxLength);

const normalizeContactPhone = (value) =>
  String(value ?? '')
    .replace(/\D+/g, '')
    .slice(0, 8);

const formatContactPhoneForInput = (value) => {
  const digits = normalizeContactPhone(value);
  if (digits.length <= 4) return digits;
  return `${digits.slice(0, 4)}-${digits.slice(4)}`;
};

const normalizeContactEmail = (value) =>
  normalizeOrderFormText(value, 120).toLowerCase();

const isValidContactEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || ''));

const getKnownCustomerEmail = (user) => {
  const candidates = [
    user?.correo_cliente,
    user?.email,
    user?.correo,
    user?.correo_usuario
  ];
  return candidates
    .map((value) => normalizeContactEmail(value))
    .find((value) => isValidContactEmail(value)) || '';
};

const getAuthenticatedCustomerContact = (user) => ({
  nombre: normalizeOrderFormText(
    user?.nombre_completo_cliente ||
      user?.nombre_completo ||
      '',
    120
  ),
  telefono: normalizeContactPhone(user?.telefono_cliente_normalizado || user?.telefono_cliente || ''),
  correo: getKnownCustomerEmail(user)
});

const buildEffectiveCustomerContact = (draft, authenticatedContact) => ({
  contactName: normalizeOrderFormText(authenticatedContact.nombre || draft.contactName, 120),
  contactPhone: normalizeContactPhone(authenticatedContact.telefono || draft.contactPhone),
  contactEmail: normalizeContactEmail(authenticatedContact.correo || draft.contactEmail)
});

const filterVisibleOrderContactErrors = (
  errors,
  { hasKnownCustomerName, hasKnownCustomerPhone, hasKnownCustomerEmail }
) => {
  const visibleErrors = { ...(errors || {}) };

  if (hasKnownCustomerName) delete visibleErrors.contactName;
  if (hasKnownCustomerPhone) delete visibleErrors.contactPhone;
  if (hasKnownCustomerEmail) delete visibleErrors.contactEmail;

  return visibleErrors;
};

const validateOrderContactContext = ({
  orderType,
  pickupPaymentMethod,
  contactName,
  contactPhone,
  contactEmail,
  deliveryAddress,
  deliveryReference,
  transferProof
}) => {
  const normalizedOrderType = String(orderType || '').trim().toLowerCase();
  const normalizedPickupMethod = String(pickupPaymentMethod || '').trim().toLowerCase();
  const normalizedName = normalizeOrderFormText(contactName, 120);
  const normalizedPhone = normalizeContactPhone(contactPhone);
  const normalizedEmail = normalizeContactEmail(contactEmail);
  const normalizedAddress = normalizeOrderFormText(deliveryAddress, 240);
  const normalizedReference = normalizeOrderFormText(deliveryReference, 240);
  const normalizedTransferProof = normalizeOrderFormText(transferProof, 120);
  const errors = {};

  if (!normalizedName) {
    errors.contactName = 'Ingresa tu nombre completo.';
  }

  if (normalizedPhone.length !== 8) {
    errors.contactPhone = 'El teléfono debe tener 8 dígitos.';
  }

  if (!normalizedEmail || !isValidContactEmail(normalizedEmail)) {
    errors.contactEmail = 'Ingresa un correo válido.';
  }

  if (normalizedOrderType === 'delivery') {
    if (!normalizedAddress) {
      errors.deliveryAddress = 'Ingresa la direccion de entrega.';
    }
    if (!normalizedReference) {
      errors.deliveryReference = 'Ingresa una referencia de entrega.';
    }
    if (!normalizedTransferProof) {
      errors.transferProof = 'Ingresa la referencia o comprobante de transferencia.';
    }
  }

  return {
    errors,
    data: {
      contacto: {
        nombre: normalizedName,
        telefono: normalizedPhone,
        correo: normalizedEmail
      },
      entrega: {
        direccion: normalizedOrderType === 'delivery' ? normalizedAddress : '',
        referencia: normalizedOrderType === 'delivery' ? normalizedReference : ''
      },
      pago: {
        metodo:
          normalizedOrderType === 'pickup'
            ? normalizedPickupMethod
            : (normalizedOrderType === 'delivery' ? 'transferencia' : 'caja'),
        comprobante_transferencia:
          normalizedOrderType === 'delivery' ? normalizedTransferProof : ''
      },
      servicio: {
        mesa: ''
      }
    }
  };
};

const buildCatalogHeroSlides = ({
  products = [],
  branchName = 'Sucursal',
  orderTypeLabel = 'Pedido',
  preferredDetailIds = [],
  customImages = []
}) => {
  const customSlides = (Array.isArray(customImages) ? customImages : [])
    .map((row, index) => ({
      id: `hero-custom-${row?.id || index}`,
      imageUrl: resolveInventarioImageUrl(String(row?.imageUrl || '').trim()),
      title: String(row?.title || '').trim() || 'Especialidad de la casa',
      subtitle: `${branchName} - ${orderTypeLabel} - Entrega estimada 20-30 min`
    }))
    .filter((row) => Boolean(row.imageUrl))
    .slice(0, 6);

  if (customSlides.length > 0) return customSlides;

  const preferredIds = toPositiveUniqueIds(preferredDetailIds);
  if (preferredIds.length === 0) return [];

  const productsWithImage = (Array.isArray(products) ? products : [])
    .map((product) => ({
      id: Number(product?.id_detalle_menu || 0),
      imageUrl: resolveInventarioImageUrl(String(product?.imagen_url || '').trim()),
      title: String(product?.nombre || '').trim() || 'Especialidad de la casa'
    }))
    .filter((product) => Boolean(product.id) && Boolean(product.imageUrl));

  if (productsWithImage.length === 0) return [];

  const productById = new Map(productsWithImage.map((product) => [product.id, product]));
  const selectedIds = [];

  preferredIds.forEach((id) => {
    const parsedId = Number(id || 0);
    if (!productById.has(parsedId) || selectedIds.includes(parsedId)) return;
    selectedIds.push(parsedId);
  });

  return selectedIds.slice(0, 6).map((id, index) => {
    const product = productById.get(id);
    return {
      id: `hero-product-${id || index}`,
      imageUrl: product?.imageUrl || '',
      title: product?.title || 'Especialidad de la casa',
      subtitle: `${branchName} - ${orderTypeLabel} - Entrega estimada 20-30 min`
    };
  });
};

const formatWhatsAppNumber = (value) => {
  const clean = String(value || '').replace(/[^\d+]/g, '').trim();
  return clean || '';
};

const getOrderTypeIconById = (orderTypeId) => {
  if (orderTypeId === PUBLIC_MENU_ORDER_TYPES.DELIVERY) return 'bi-truck';
  if (orderTypeId === PUBLIC_MENU_ORDER_TYPES.PICKUP) return 'bi-bag-check-fill';
  if (orderTypeId === PUBLIC_MENU_ORDER_TYPES.DINE_IN) return 'bi-shop';
  return 'bi-receipt-cutoff';
};

// Paso 3: catalogo real basado en menu_vigente + detalle_menu.
const CatalogScreen = () => {
  const navigate = useNavigate();
  const outletContext = useOutletContext() || {};
  const { user, logout, loading: authLoading } = useAuth();
  const { state, actions, isPreviewAdmin, canTrackOrders } = usePublicMenuFlow();
  const branchId = state.selectedBranch?.id;
  const orderType = state.orderType;
  const { pending, blocked: orderTrackingBlocked } = state.orderJournal;
  const theme = outletContext.theme || 'dark';
  const onToggleTheme = outletContext.onToggleTheme;

  const {
    products,
    liveCatalog,
    isCurrentCatalog,
    availableProducts,
    filteredProducts,
    categories,
    menuSummary,
    selectedCategory,
    loading,
    error,
    syncWarning,
    stats,
    setSearchTerm,
    setSelectedCategory,
    reloadCatalog
  } = useCatalogProducts({ branchId, orderType, isPreviewAdmin });
  const {
    branches,
    loading: branchesLoading,
    error: branchesError,
    reloadBranches
  } = useBranches();

  const preferredBranch = useMemo(
    () => state.selectedBranch || branches.find((branch) => branch?.isOpen) || branches[0] || null,
    [branches, state.selectedBranch]
  );
  const liveSelectedBranch = useMemo(() => {
    if (!state.selectedBranch?.id) return state.selectedBranch || null;
    return branches.find((branch) => Number(branch?.id) === Number(state.selectedBranch?.id)) || state.selectedBranch;
  }, [branches, state.selectedBranch]);
  const hasOpenBranches = useMemo(
    () => (Array.isArray(branches) ? branches.some((branch) => branch?.isOpen !== false) : false),
    [branches]
  );
  const authenticatedCustomerContact = useMemo(
    () => getAuthenticatedCustomerContact(user),
    [user]
  );

  const [cartOpen, setCartOpen] = useState(false);
  const [authRequired, setAuthRequired] = useState({ open: false, message: '' });
  const [homeConfirmOpen, setHomeConfirmOpen] = useState(false);
  const [entrySetupDismissed, setEntrySetupDismissed] = useState(loadEntrySetupDismissed);
  const [entrySetupOpen, setEntrySetupOpen] = useState(false);
  const [entrySetupBranchId, setEntrySetupBranchId] = useState('');
  const [entrySetupOrderType, setEntrySetupOrderType] = useState('');
  const [orderContactContextOpen, setOrderContactContextOpen] = useState(false);
  const [orderContactContextResumeConfig, setOrderContactContextResumeConfig] = useState({
    keepCartSheetVisible: false
  });
  const [orderContactContextDraft, setOrderContactContextDraft] = useState({
    contactName: authenticatedCustomerContact.nombre,
    contactPhone: authenticatedCustomerContact.telefono,
    contactEmail: authenticatedCustomerContact.correo,
    deliveryAddress: '',
    deliveryReference: '',
    transferProof: ''
  });
  const [orderContactContextErrors, setOrderContactContextErrors] = useState({});
  const [closedHoursConfirmOpen, setClosedHoursConfirmOpen] = useState(false);
  const [closedHoursDismissedByBranch, setClosedHoursDismissedByBranch] = useState(
    loadDismissedClosedHoursBranches
  );
  const [orderSuccess, setOrderSuccess] = useState({ open: false, order: null });
  const [confirmingOrder, setConfirmingOrder] = useState(false);
  const [closeAttemptConfirmation, setCloseAttemptConfirmation] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailItem, setDetailItem] = useState(null);
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroCarouselConfig, setHeroCarouselConfig] = useState({
    byBranch: {},
    customByBranch: {},
    contactPhones: { ...EMPTY_HERO_CONTACT_PHONES }
  });
  const [cartFabPulse, setCartFabPulse] = useState(false);
  const [recentlyAddedId, setRecentlyAddedId] = useState(null);
  const [categorySwitching, setCategorySwitching] = useState(false);
  const heroTimerRef = useRef(null);
  const recentlyAddedTimerRef = useRef(null);
  const categorySwitchTimerRef = useRef(null);
  const confirmLockRef = useRef(false);
  const confirmOriginRef = useRef('');
  const authRedirectRef = useRef(false);
  const previousTotalItemsRef = useRef(0);
  const catalogAnchorRef = useRef(null);
  const prefersReducedMotion = usePrefersReducedMotion();
  const playOrderSuccessSound = useOrderSuccessSound();
  const shouldPromptEntrySetup =
    !branchesLoading &&
    !entrySetupDismissed &&
    hasOpenBranches &&
    !state.selectedBranch?.id &&
    !state.orderType;
  const pauseAutoContextBootstrap = shouldPromptEntrySetup || entrySetupOpen;

  const {
    items: cartItems,
    totalItems,
    total,
    addItem,
    increaseItemByLine,
    decreaseItemByLine,
    removeItemByLine,
    increaseSimpleItem,
    decreaseSimpleItem,
    clearCart,
    buildOrderPayload
  } = usePublicMenuCart({
    branch: state.selectedBranch
  });

  const showRegisteredOrder = useCallback((order, attempt, recovered) => {
    setCartOpen(false);
    setOrderContactContextOpen(false);
    setClosedHoursConfirmOpen(false);
    playOrderSuccessSound();
    setOrderSuccess({ open: true, order, attempt, recovered });
  }, [playOrderSuccessSound]);

  const onRecovered = useCallback((order, attempt) => {
    showRegisteredOrder(order, attempt, true);
  }, [showRegisteredOrder]);

  const { checkPendingOrder, closePendingOrder, checking: checkingOrder, message: recoveryMessage } =
    usePublicOrderRecovery({
      actions, customerId: Number(user?.id_cliente), pending, submitting: confirmingOrder, onRecovered
    });
  const canManagePendingOrder = Boolean(pending && !checkingOrder && !confirmingOrder);
  const showCloseAttemptConfirmation = Boolean(closeAttemptConfirmation && closeAttemptConfirmation.key === pending?.key);
  const openCloseAttemptConfirmation = () => {
    setCartOpen(false);
    setCloseAttemptConfirmation(pending);
  };

  const reconcileWithCatalog = useCallback((catalog, expected) => {
    if (!isCurrentCatalog(catalog) || catalog.menu.idSucursal !== Number(expected.selectedBranch?.id) ||
        expected.orderType !== catalog.orderType || expected.orderJournal.pending) return null;
    const result = reconcileCartItems(expected.cartItems, catalog.items);
    if (result.items !== expected.cartItems) {
      actions.updateCart(expected.cartRevision, (items) => items === expected.cartItems ? result.items : items);
    }
    if (result.messages.length) {
      actions.pushToast({ type: 'info', durationMs: 7000, message: result.messages.join(' ') });
    }
    return result;
  }, [actions, isCurrentCatalog]);

  useEffect(() => {
    if (confirmingOrder) return;
    reconcileWithCatalog(liveCatalog, actions.getState());
  }, [actions, confirmingOrder, liveCatalog, reconcileWithCatalog]);

  useEffect(() => {
    if (!shouldPromptEntrySetup || entrySetupDismissed) return;
    setEntrySetupOpen(true);
  }, [entrySetupDismissed, shouldPromptEntrySetup]);

  useEffect(() => {
    if (pauseAutoContextBootstrap) return;
    if (!state.selectedBranch?.id && preferredBranch?.id) {
      actions.selectBranch(preferredBranch);
    }
  }, [actions, pauseAutoContextBootstrap, preferredBranch, state.selectedBranch?.id]);

  useEffect(() => {
    if (!state.selectedBranch?.id || !liveSelectedBranch?.id) return;

    const changed =
      String(liveSelectedBranch?.name || '') !== String(state.selectedBranch?.name || '') ||
      String(liveSelectedBranch?.displayName || '') !== String(state.selectedBranch?.displayName || '') ||
      String(liveSelectedBranch?.schedule || '') !== String(state.selectedBranch?.schedule || '') ||
      String(liveSelectedBranch?.statusLabel || '') !== String(state.selectedBranch?.statusLabel || '') ||
      String(liveSelectedBranch?.closedReason || '') !== String(state.selectedBranch?.closedReason || '') ||
      Boolean(liveSelectedBranch?.isOpen) !== Boolean(state.selectedBranch?.isOpen);

    if (changed) {
      actions.selectBranch(liveSelectedBranch);
    }
  }, [actions, liveSelectedBranch, state.selectedBranch]);

  useEffect(() => {
    if (pauseAutoContextBootstrap) return;
    if (!state.selectedBranch?.id) return;
    if (!state.orderType) {
      actions.selectOrderType(PUBLIC_MENU_ORDER_TYPES.DINE_IN);
    }
  }, [actions, pauseAutoContextBootstrap, state.orderType, state.selectedBranch?.id]);

  useEffect(() => {
    let isMounted = true;

    const loadHeroCarouselConfig = async () => {
      try {
        const response = await publicMenuBootstrapService.getHeroCarouselConfig();
        if (!isMounted) return;
        setHeroCarouselConfig(normalizeHeroCarouselConfig(response));
      } catch {
        if (!isMounted) return;
        setHeroCarouselConfig({
          byBranch: {},
          customByBranch: {},
          contactPhones: { ...EMPTY_HERO_CONTACT_PHONES }
        });
      }
    };

    void loadHeroCarouselConfig();
    return () => {
      isMounted = false;
    };
  }, []);

  const cartQuantityByDetail = useMemo(
    () => {
      const map = new Map();
      (Array.isArray(cartItems) ? cartItems : []).forEach((item) => {
        const idDetalle = Number(item?.id_detalle_menu || 0);
        if (!idDetalle) return;
        const current = Number(map.get(idDetalle) || 0);
        map.set(idDetalle, current + Number(item?.cantidad || 0));
      });
      return map;
    },
    [cartItems]
  );
  const orderTypeLabel = getOrderTypeLabel(orderType);
  const greetingName = getGreetingName(user);
  const selectedBranchOpen = liveSelectedBranch?.isOpen === true;
  const branchStatusKnown = typeof liveSelectedBranch?.isOpen === 'boolean';
  const branchScheduleText = liveSelectedBranch?.schedule || 'Horario no configurado';
  const branchClosedReason = liveSelectedBranch?.closedReason || `Disponible de ${branchScheduleText}`;
  const orderTrackingUnavailable = orderTrackingBlocked || Boolean(user && !canTrackOrders && !isPreviewAdmin);
  const orderDisabledReason =
    (isPreviewAdmin && 'Vista previa') ||
    (pending && 'Pedido por verificar') ||
    (orderTrackingUnavailable && 'Seguimiento no disponible') ||
    (state.omittedNotes && 'Revisa las notas de cocina') ||
    (!selectedBranchOpen && (branchStatusKnown ? 'Sucursal cerrada' : 'Verificando sucursal')) ||
    (!liveCatalog && 'Catálogo sin verificar') ||
    '';
  const orderDisabled = Boolean(orderDisabledReason);
  const transferInfoMessage = useMemo(() => {
    const account = normalizeOrderFormText(state.selectedBranch?.transferAccount || '', 120);
    const whatsapp = formatWhatsAppNumber(state.selectedBranch?.whatsapp || '');

    if (account && whatsapp) {
      return `Envia tu transferencia de la cuenta ${account} y registra aqui la referencia. Si necesitas apoyo, escribe al WhatsApp ${whatsapp}.`;
    }

    if (account) {
      return `Envia tu transferencia de la cuenta ${account} y registra aqui la referencia del comprobante.`;
    }

    if (whatsapp) {
      return `Registra aqui tu referencia de transferencia. Si necesitas apoyo, escribe al WhatsApp ${whatsapp}.`;
    }

    return 'Registra aqui la referencia o comprobante de tu transferencia para confirmar el delivery.';
  }, [state.selectedBranch?.transferAccount, state.selectedBranch?.whatsapp]);
  const hasKnownCustomerName = Boolean(authenticatedCustomerContact.nombre);
  const hasKnownCustomerEmail = isValidContactEmail(authenticatedCustomerContact.correo);
  const hasKnownCustomerPhone = normalizeContactPhone(authenticatedCustomerContact.telefono).length === 8;
  const isOnlyMissingCustomerPhone =
    hasKnownCustomerName && hasKnownCustomerEmail && !hasKnownCustomerPhone;
  const orderContactModalTitle = isOnlyMissingCustomerPhone
    ? 'Completa tu telefono de contacto'
    : orderType === 'delivery'
      ? 'COMPLETA TU PEDIDO PARA DELIVERY'
      : orderType === 'pickup'
        ? 'COMPLETA TU PEDIDO PARA RETIRO EN LOCAL'
        : 'COMPLETA TU PEDIDO PARA COMER EN LOCAL';
  const orderContactModalMessage = isOnlyMissingCustomerPhone
    ? 'Ya tenemos tu nombre y correo. Solo necesitamos tu telefono para confirmar el pedido.'
    : orderType === 'delivery'
      ? 'Necesitamos estos datos para confirmar tu pedido a domicilio sin errores.'
      : 'Necesitamos tus datos de contacto para confirmar tu pedido sin errores.';
  const liveBranchId = Number(liveSelectedBranch?.id || 0);
  const liveBranchKey = liveBranchId > 0 ? String(liveBranchId) : '';
  const topNavCategories = useMemo(
    () => {
      const visibleCategories = categories.filter((category) => category !== 'all');
      if (visibleCategories.length === 0) {
        // Evita el "flash" inicial de solo Snacks/Helados mientras termina de cargar QA.
        return loading ? [...FALLBACK_TOP_NAV_CATEGORIES] : [];
      }
      return visibleCategories.slice(0, 10);
    },
    [categories, loading]
  );
  const activeCategoryLabel = selectedCategory === 'all' ? 'Todo el menu' : formatPublicMenuCategoryLabel(selectedCategory);
  const isCatalogLanding = selectedCategory === 'all';
  const hasVisibleProducts = !isCatalogLanding && filteredProducts.length > 0;
  const hasSelectedCategory = !isCatalogLanding;
  const shouldUseFixedHeader = hasSelectedCategory || detailOpen;
  const [showJonnyExperience, setShowJonnyExperience] = useState(true);
  const preferredHeroDetailIds = useMemo(
    () => resolveHeroSelectionByBranch(heroCarouselConfig, branchId),
    [branchId, heroCarouselConfig]
  );
  const customHeroSlides = useMemo(
    () => resolveHeroCustomByBranch(heroCarouselConfig, branchId),
    [branchId, heroCarouselConfig]
  );
  const heroContactPhones = useMemo(
    () => normalizeHeroContactPhones(heroCarouselConfig?.contactPhones),
    [heroCarouselConfig]
  );
  const landingContactPhones = useMemo(
    () => {
      const fallbackWhatsapp = String(state.selectedBranch?.whatsapp || '').trim();
      return {
        primary: heroContactPhones.primary || fallbackWhatsapp,
        secondary: heroContactPhones.secondary,
        whatsapp: heroContactPhones.whatsapp || fallbackWhatsapp
      };
    },
    [
      heroContactPhones.primary,
      heroContactPhones.secondary,
      heroContactPhones.whatsapp,
      state.selectedBranch?.whatsapp
    ]
  );
  const heroSlides = useMemo(
    () =>
      buildCatalogHeroSlides({
        products: availableProducts,
        branchName: state.selectedBranch?.displayName || state.selectedBranch?.name || 'Sucursal',
        orderTypeLabel,
        preferredDetailIds: preferredHeroDetailIds,
        customImages: customHeroSlides
      }),
    [
      availableProducts,
      customHeroSlides,
      orderTypeLabel,
      preferredHeroDetailIds,
      state.selectedBranch?.displayName,
      state.selectedBranch?.name
    ]
  );

  useEffect(() => {
    setShowJonnyExperience(!hasSelectedCategory && !hasVisibleProducts);
  }, [hasSelectedCategory, hasVisibleProducts]);

  useEffect(() => {
    const previous = Number(previousTotalItemsRef.current || 0);
    if (totalItems > previous) {
      setCartFabPulse(true);
      const timer = window.setTimeout(() => setCartFabPulse(false), 520);
      previousTotalItemsRef.current = totalItems;
      return () => window.clearTimeout(timer);
    }
    previousTotalItemsRef.current = totalItems;
    return undefined;
  }, [totalItems]);

  useEffect(() => {
    if (heroIndex <= heroSlides.length - 1) return;
    setHeroIndex(0);
  }, [heroIndex, heroSlides.length]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const branchIds = Object.keys(closedHoursDismissedByBranch || {});
      window.sessionStorage.setItem(CLOSED_HOURS_DISMISS_STORAGE_KEY, JSON.stringify(branchIds));
    } catch {
      // Silencioso: si sessionStorage falla, no bloqueamos el menu.
    }
  }, [closedHoursDismissedByBranch]);

  useEffect(() => {
    if (!liveBranchId || !branchStatusKnown || pending || orderSuccess.open) {
      setClosedHoursConfirmOpen(false);
      return;
    }

    if (selectedBranchOpen) {
      setClosedHoursConfirmOpen(false);
      return;
    }

    if (closedHoursDismissedByBranch[liveBranchKey]) {
      setClosedHoursConfirmOpen(false);
      return;
    }

    setClosedHoursConfirmOpen(true);
  }, [branchStatusKnown, closedHoursDismissedByBranch, liveBranchId, liveBranchKey, orderSuccess.open, pending, selectedBranchOpen]);

  useEffect(() => {
    if (heroTimerRef.current) {
      window.clearInterval(heroTimerRef.current);
      heroTimerRef.current = null;
    }
    if (heroSlides.length <= 1 || prefersReducedMotion) return undefined;

    heroTimerRef.current = window.setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % heroSlides.length);
    }, HERO_AUTOPLAY_MS);

    return () => {
      if (!heroTimerRef.current) return;
      window.clearInterval(heroTimerRef.current);
      heroTimerRef.current = null;
    };
  }, [heroSlides.length, prefersReducedMotion]);

  useEffect(() => () => {
    if (!recentlyAddedTimerRef.current) return;
    window.clearTimeout(recentlyAddedTimerRef.current);
    recentlyAddedTimerRef.current = null;
  }, []);

  useEffect(() => () => {
    if (!categorySwitchTimerRef.current) return;
    window.clearTimeout(categorySwitchTimerRef.current);
    categorySwitchTimerRef.current = null;
  }, []);

  const goToHeroSlide = (index) => {
    if (!heroSlides.length) return;
    const normalized = (index + heroSlides.length) % heroSlides.length;
    setHeroIndex(normalized);
  };

  const openConfigSheet = (product) => {
    setDetailItem(product);
    setDetailOpen(true);
  };

  const closeConfigSheet = () => {
    setDetailOpen(false);
    setDetailItem(null);
  };

  const handleCardAdd = (product) => {
    if (requiresItemConfiguration(product)) {
      openConfigSheet(product);
      return;
    }

    addItem(product, { cantidad: 1 });
    const id = Number(product?.id_detalle_menu || 0);
    if (id > 0) {
      setRecentlyAddedId(id);
      if (recentlyAddedTimerRef.current) window.clearTimeout(recentlyAddedTimerRef.current);
      recentlyAddedTimerRef.current = window.setTimeout(() => setRecentlyAddedId(null), 580);
    }
  };

  const handleCardIncrease = (product) => {
    increaseSimpleItem(product);
    const id = Number(product?.id_detalle_menu || 0);
    if (id > 0) {
      setRecentlyAddedId(id);
      if (recentlyAddedTimerRef.current) window.clearTimeout(recentlyAddedTimerRef.current);
      recentlyAddedTimerRef.current = window.setTimeout(() => setRecentlyAddedId(null), 580);
    }
  };

  const handleCardDecrease = (product) => {
    decreaseSimpleItem(product);
  };

  const handleScrollToCatalog = () => {
    catalogAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSelectCategory = (category) => {
    setCategorySwitching(true);
    setSearchTerm('');
    setSelectedCategory(category);

    if (categorySwitchTimerRef.current) window.clearTimeout(categorySwitchTimerRef.current);
    categorySwitchTimerRef.current = window.setTimeout(() => {
      setCategorySwitching(false);
      categorySwitchTimerRef.current = null;
    }, prefersReducedMotion ? 220 : 720);
  };

  const handleConfiguredAdd = (product, configuration) => {
    addItem(product, configuration);
    const id = Number(product?.id_detalle_menu || 0);
    if (id > 0) {
      setRecentlyAddedId(id);
      if (recentlyAddedTimerRef.current) window.clearTimeout(recentlyAddedTimerRef.current);
      recentlyAddedTimerRef.current = window.setTimeout(() => setRecentlyAddedId(null), 580);
    }
    closeConfigSheet();
  };

  const closeAuthRequiredModal = () => {
    authRedirectRef.current = false;
    setAuthRequired({ open: false, message: '' });
  };

  const goToLoginFromAuthModal = () => {
    closeAuthRequiredModal();
    navigate('/auth/login?from=public-menu');
  };

  const closeOrderSuccessModal = () => {
    setCartOpen(false);
    setOrderSuccess({ open: false, order: null });
  };

  const handleHomeClick = () => {
    if (cartItems.length > 0) {
      setHomeConfirmOpen(true);
      return;
    }

    navigate('/menu-publico');
  };

  const markEntrySetupDismissed = () => {
    setEntrySetupDismissed(true);
    saveEntrySetupDismissed();
  };

  const handleEntrySetupContinue = () => {
    const nextBranchId = Number(entrySetupBranchId || 0);
    const selectedBranchFromModal =
      branches.find((branch) => Number(branch?.id || 0) === nextBranchId) || null;
    const normalizedOrderType = String(entrySetupOrderType || '').trim();
    if (!selectedBranchFromModal || !normalizedOrderType) return;

    actions.selectBranch(selectedBranchFromModal);
    actions.selectOrderType(normalizedOrderType);
    if (normalizedOrderType === PUBLIC_MENU_ORDER_TYPES.PICKUP && !state.pickupPaymentMethod) {
      actions.setPickupPaymentMethod('caja');
    }
    setEntrySetupOpen(false);
    markEntrySetupDismissed();
  };

  const handleEntrySetupViewMenu = () => {
    setEntrySetupOpen(false);
    markEntrySetupDismissed();
  };

  const closeOrderContactContextModal = () => {
    setOrderContactContextOpen(false);
    setOrderContactContextErrors({});
    setOrderContactContextResumeConfig({ keepCartSheetVisible: false });
    setOrderContactContextDraft({
      contactName: authenticatedCustomerContact.nombre,
      contactPhone: authenticatedCustomerContact.telefono,
      contactEmail: authenticatedCustomerContact.correo,
      deliveryAddress: '',
      deliveryReference: '',
      transferProof: ''
    });
  };

  const handleOrderContactContextChange = (field, value) => {
    const nextValue =
      field === 'contactPhone'
        ? normalizeContactPhone(value)
        : field === 'contactEmail'
          ? normalizeContactEmail(value)
          : value;

    setOrderContactContextDraft((current) => ({
      ...current,
      [field]: nextValue
    }));

    setOrderContactContextErrors((current) => {
      if (!current?.[field]) return current;
      return {
        ...current,
        [field]: ''
      };
    });
  };

  const buildOrderContactContextDraft = (draft = orderContactContextDraft) => ({
    ...draft,
    ...buildEffectiveCustomerContact(draft, authenticatedCustomerContact)
  });

  const cancelHomeNavigation = () => {
    setHomeConfirmOpen(false);
  };

  const confirmHomeNavigation = () => {
    setHomeConfirmOpen(false);
    setCartOpen(false);
    clearCart();
    navigate('/menu-publico');
  };

  const continueBrowsingClosedMenu = () => {
    const dismissBranchId = Number(liveSelectedBranch?.id || state.selectedBranch?.id || 0);
    if (dismissBranchId > 0) {
      const branchKey = String(dismissBranchId);
      setClosedHoursDismissedByBranch((prev) => ({ ...prev, [branchKey]: true }));
    }
    setClosedHoursConfirmOpen(false);
  };

  const handleLogout = async () => {
    actions.resetFlow();
    setCartOpen(false);
    closeConfigSheet();
    closeOrderContactContextModal();
    await logout();
    navigate('/menu-publico');
  };

  useEffect(() => {
    setOrderContactContextErrors({});
    setOrderContactContextOpen(false);
  }, [orderType]);

  // Guarda menu vigente en store para los siguientes pasos del flujo.
  useEffect(() => {
    actions.selectMenu(menuSummary);
  }, [actions, menuSummary]);

  const handleConfirmOrder = async ({
    keepCartSheetVisible = false,
    skipContextPrompt = false
  } = {}) => {
    if (confirmingOrder || confirmLockRef.current || isPreviewAdmin) return;
    const journal = actions.checkOrderJournal();
    if (journal.pending) {
      void checkPendingOrder();
      return;
    }
    if (actions.getState().omittedNotes) {
      setCartOpen(true);
      return;
    }
    if (authLoading) {
      actions.pushToast({
        type: 'info',
        message: 'Estamos validando tu sesion. Intenta nuevamente en un momento.'
      });
      return;
    }

    if (!user) {
      setCartOpen(false);
      setOrderContactContextOpen(false);
      setAuthRequired({
        open: true,
        message: 'Inicia sesion como cliente para confirmar tu pedido.'
      });
      return;
    }

    if (!canTrackOrders || journal.blocked) {
      actions.pushToast({
        type: 'error',
        message: 'No se pudo asegurar el seguimiento del envío. Verifica tu sesión y vuelve al menú.'
      });
      return;
    }

    if (!selectedBranchOpen) {
      if (branchStatusKnown) setClosedHoursConfirmOpen(true);
      return;
    }

    const pickupPaymentMethod = String(state.pickupPaymentMethod || '')
      .trim()
      .toLowerCase();
    if (orderType === 'pickup' && !['caja', 'transferencia'].includes(pickupPaymentMethod)) {
      actions.pushToast({
        type: 'error',
        message: 'Selecciona metodo de pago en Tipo de pedido antes de confirmar.'
      });
      navigate(getPublicMenuPathByStep(PUBLIC_MENU_STEPS.ORDER_TYPE));
      return;
    }

    const effectiveContactDraft = buildOrderContactContextDraft();
    const orderContactValidation = validateOrderContactContext({
      orderType,
      pickupPaymentMethod,
      contactName: effectiveContactDraft.contactName,
      contactPhone: effectiveContactDraft.contactPhone,
      contactEmail: effectiveContactDraft.contactEmail,
      deliveryAddress: effectiveContactDraft.deliveryAddress,
      deliveryReference: effectiveContactDraft.deliveryReference,
      transferProof: effectiveContactDraft.transferProof
    });

    if (
      !skipContextPrompt &&
      Object.keys(orderContactValidation.errors).length > 0
    ) {
      const visibleErrors = filterVisibleOrderContactErrors(orderContactValidation.errors, {
        hasKnownCustomerName,
        hasKnownCustomerPhone,
        hasKnownCustomerEmail
      });
      setCartOpen(false);
      setOrderContactContextDraft(effectiveContactDraft);
      setOrderContactContextErrors(visibleErrors);
      setOrderContactContextResumeConfig({ keepCartSheetVisible });
      setOrderContactContextOpen(true);
      return;
    }

    if (Object.keys(orderContactValidation.errors).length > 0) {
      actions.pushToast({
        type: 'error',
        message: 'Completa los datos obligatorios del pedido antes de confirmar.'
      });
      return;
    }

    const expected = actions.getState();
    if (!expected.cartItems.length || expected.cartItems !== cartItems ||
        expected.cartRevision !== state.cartRevision || expected.pickupPaymentMethod !== state.pickupPaymentMethod) return;

    let reservedAttempt = null;
    let sentAttempt = null;
    try {
      confirmOriginRef.current = keepCartSheetVisible ? 'cart-sheet' : 'summary';
      confirmLockRef.current = true;
      setConfirmingOrder(true);

      const catalog = await reloadCatalog({ forConfirmation: true });
      if (!actions.isActive()) return;
      const current = actions.getState();
      if (!catalog) {
        actions.pushToast({ type: 'error', message: 'No pudimos verificar el menú. Intenta nuevamente.' });
        return;
      }
      if (current.cartRevision !== expected.cartRevision || current.cartItems !== expected.cartItems ||
          current.pickupPaymentMethod !== expected.pickupPaymentMethod ||
          current.orderJournal.rejectedAttempts !== expected.orderJournal.rejectedAttempts) {
        actions.pushToast({ type: 'info', message: 'El carrito cambió. Revísalo antes de confirmar.' });
        return;
      }
      const result = reconcileWithCatalog(catalog, current);
      if (!result || result.messages.length || !result.items.length) return;
      if (liveCatalog?.menu &&
          (liveCatalog.menu.idMenu !== catalog.menu.idMenu ||
            liveCatalog.menu.idMenuVigente !== catalog.menu.idMenuVigente)) {
        actions.pushToast({ type: 'info', message: 'El menú cambió. Revisa tu carrito antes de confirmar.' });
        return;
      }

      const ready = actions.getState();
      const reservation = await actions.reserveOrder(ready);
      if (reservation.status === 'reserved') reservedAttempt = reservation.attempt;
      if (!actions.isActive()) return;
      if (reservation.status === 'pending') return;
      if (reservation.status === 'review-notes') {
        setCartOpen(true);
        return;
      }
      if (reservation.status !== 'reserved') {
        actions.pushToast({
          type: 'error',
          message: reservation.status === 'changed'
            ? 'El carrito cambió. Revísalo antes de confirmar.'
            : 'No pudimos guardar el seguimiento del envío. Tu pedido sigue en el carrito.'
        });
        return;
      }

      const { attempt } = reservation;
      const dispatchState = actions.getState();
      if (!isCurrentCatalog(catalog) || dispatchState.cartRevision !== ready.cartRevision ||
          dispatchState.cartItems !== ready.cartItems ||
          dispatchState.pickupPaymentMethod !== ready.pickupPaymentMethod ||
          dispatchState.selectedBranch?.isOpen === false) {
        actions.pushToast({ type: 'info', message: 'El catálogo o el carrito cambió. Revísalo antes de confirmar.' });
        return;
      }
      const payload = {
        ...buildOrderPayload(result.items),
        tipo_pedido: orderType,
        contacto: orderContactValidation.data.contacto,
        entrega: orderContactValidation.data.entrega,
        pago: orderContactValidation.data.pago,
        servicio: orderContactValidation.data.servicio,
        idempotency_key: attempt.key
      };
      if (orderType === 'pickup' && pickupPaymentMethod === 'transferencia') {
        const whatsapp = formatWhatsAppNumber(state.selectedBranch?.whatsapp || '');
        actions.pushToast({
          type: 'info',
          durationMs: 7000,
          message: whatsapp
            ? `Envía tu comprobante de transferencia al WhatsApp ${whatsapp}.`
            : 'Envía tu comprobante de transferencia al WhatsApp de la sucursal.'
        });
      }

      if (!actions.beginOrderDispatch(attempt)) return;
      sentAttempt = attempt;
      const created = await publicMenuBootstrapService.createOrder(payload);
      if (isRegisteredPublicOrder(created) &&
          Number(created.id_sucursal) === attempt.branchId &&
          Number(created.id_cliente) === Number(user.id_cliente) &&
          created.idempotency?.key === attempt.key &&
          await actions.completeOrder(attempt) &&
          actions.isActive()) {
        showRegisteredOrder(created, attempt, false);
      }
    } catch (e) {
      const rejected = sentAttempt && await actions.releaseRejectedOrder(sentAttempt, e);
      if (!actions.isActive()) return;
      if (isPublicMenuAuthError(e)) {
        if (!authRedirectRef.current) {
          authRedirectRef.current = true;
          setCartOpen(false);
          setAuthRequired({
            open: true,
            message: toPublicMenuUiErrorMessage(
              e,
              'Tu sesión de cliente no es válida. Inicia sesión para confirmar el pedido.'
            )
          });
        }
        return;
      }

      if (rejected) {
        if (e?.data?.review_reason) {
          await reloadCatalog({ forConfirmation: true });
          if (!actions.isActive()) return;
        }
        actions.pushToast({
          type: 'error',
          message: 'El servidor rechazó el envío. ' + toPublicMenuUiErrorMessage(e, 'Revisa tu carrito antes de volver a confirmar.')
        });
        return;
      }

      actions.pushToast({
        type: 'error',
        message: actions.getState().orderJournal.pending
          ? 'No pudimos confirmar el envío. Estamos verificando el pedido con la misma llave.'
          : toPublicMenuUiErrorMessage(e, 'No se pudo preparar el pedido.')
      });
    } finally {
      if (reservedAttempt && !sentAttempt) await actions.releaseUndispatchedOrder(reservedAttempt);
      confirmOriginRef.current = '';
      setConfirmingOrder(false);
      confirmLockRef.current = false;
    }
  };

  const handleOrderContactContextConfirm = () => {
    const effectiveContactDraft = buildOrderContactContextDraft();
    const validation = validateOrderContactContext({
      orderType,
      pickupPaymentMethod: String(state.pickupPaymentMethod || '').trim().toLowerCase(),
      contactName: effectiveContactDraft.contactName,
      contactPhone: effectiveContactDraft.contactPhone,
      contactEmail: effectiveContactDraft.contactEmail,
      deliveryAddress: effectiveContactDraft.deliveryAddress,
      deliveryReference: effectiveContactDraft.deliveryReference,
      transferProof: effectiveContactDraft.transferProof
    });

    if (Object.keys(validation.errors).length > 0) {
      const visibleErrors = filterVisibleOrderContactErrors(validation.errors, {
        hasKnownCustomerName,
        hasKnownCustomerPhone,
        hasKnownCustomerEmail
      });
      setOrderContactContextDraft(effectiveContactDraft);
      setOrderContactContextErrors(visibleErrors);
      return;
    }

    setOrderContactContextDraft(effectiveContactDraft);
    setOrderContactContextErrors({});
    setOrderContactContextOpen(false);
    void handleConfirmOrder({
      keepCartSheetVisible: orderContactContextResumeConfig.keepCartSheetVisible,
      skipContextPrompt: true
    });
  };

  // Permite corregir sucursal desde catalogo sin mezclar carrito entre sedes.
  const handleChangeBranch = () => {
    closeConfigSheet();
    actions.selectBranch(null);
    navigate(getPublicMenuPathByStep(PUBLIC_MENU_STEPS.BRANCH));
  };

  const handleSelectBranchFromHeader = (branch) => {
    const nextBranchId = Number(branch?.id || 0);
    if (!nextBranchId) return;

    if (Number(state.selectedBranch?.id || 0) === nextBranchId) {
      setSelectedCategory('all');
      return;
    }

    closeConfigSheet();
    actions.selectBranch(branch);
    if (orderType) actions.selectOrderType(orderType);
    if (orderType === 'pickup' && state.pickupPaymentMethod) {
      actions.setPickupPaymentMethod(state.pickupPaymentMethod);
    }
    setSelectedCategory('all');
  };

  // Permite ajustar el tipo de pedido desde catalogo manteniendo el flujo existente.
  const handleChangeOrderType = (nextOrderType) => {
    const normalized = String(nextOrderType || '').trim();
    if (!normalized || normalized === orderType) return;

    closeConfigSheet();
    actions.selectOrderType(normalized);
    if (normalized === 'pickup' && !state.pickupPaymentMethod) {
      actions.setPickupPaymentMethod('caja');
    }
    setSelectedCategory('all');
  };

  if (error && !pending && !orderTrackingUnavailable && !orderSuccess.open) {
    return (
      <StateBlock
        variant="error"
        title="No pudimos cargar el catalogo"
        description={error}
        actionLabel="Reintentar"
        onAction={() => reloadCatalog()}
      />
    );
  }

  if (!loading && branchId && !products.length && !pending && !orderTrackingUnavailable && !orderSuccess.open) {
    return (
      <StateBlock
        variant="empty"
        title="Menu no disponible"
        description="Esta sucursal no tiene menu disponible en este momento."
      />
    );
  }

  return (
    <section
      className={`pm-screen pm-catalog-screen ${totalItems > 0 ? 'pm-catalog-screen--with-cart' : ''} ${shouldUseFixedHeader ? 'pm-catalog-screen--header-fixed' : ''}`.trim()}
      aria-label="Catalogo publico"
    >
      <PremiumCatalogHeader
        categories={topNavCategories}
        selectedCategory={selectedCategory}
        onSelectCategory={handleSelectCategory}
        branchName={state.selectedBranch?.displayName || state.selectedBranch?.name || 'Sucursal'}
        branchId={state.selectedBranch?.id}
        orderTypeLabel={orderTypeLabel}
        orderType={orderType}
        onChangeBranch={handleChangeBranch}
        onSelectBranch={handleSelectBranchFromHeader}
        branches={branches}
        branchesLoading={branchesLoading}
        branchesError={branchesError}
        onReloadBranches={reloadBranches}
        onChangeOrderType={handleChangeOrderType}
        onHomeClick={handleHomeClick}
        onUserClick={() => navigate('/auth/login?from=public-menu&intent=login')}
        onLogout={handleLogout}
        onCartClick={() => setCartOpen(true)}
        cartCount={totalItems}
        greetingName={greetingName}
        theme={theme}
        onToggleTheme={onToggleTheme}
      />

      {isCatalogLanding && heroSlides.length > 0 ? (
        <PremiumHero
          slides={heroSlides}
          heroIndex={heroIndex}
          branchName={state.selectedBranch?.displayName || state.selectedBranch?.name || ''}
          orderTypeLabel={orderTypeLabel}
          onPrev={() => goToHeroSlide(heroIndex - 1)}
          onNext={() => goToHeroSlide(heroIndex + 1)}
          onSelectSlide={goToHeroSlide}
          onPrimaryAction={handleScrollToCatalog}
        />
      ) : null}

      {showJonnyExperience ? <JonnyExperienceSection contactPhones={landingContactPhones} /> : null}

      {pending || orderTrackingUnavailable ? (
        <StateBlock
          variant="warning"
          title={pending ? 'Pedido por verificar' : 'Seguimiento del pedido no disponible'}
          description={pending
            ? (recoveryMessage || 'Estamos confirmando si el restaurante recibió tu pedido.')
            : orderTrackingBlocked
              ? 'No pudimos validar el seguimiento de tu último envío.'
              : 'El navegador debe permitir guardar y reservar el envío para confirmar un pedido.'}
          actionLabel={canManagePendingOrder ? 'Consultar pedido' : undefined}
          onAction={checkPendingOrder}
          secondaryAction={canManagePendingOrder && !cartOpen ? (
            <button type="button" className="btn btn-outline-dark btn-sm" onClick={openCloseAttemptConfirmation}>
              Cerrar intento
            </button>
          ) : null}
        />
      ) : null}

      {state.omittedNotes && !cartOpen && !pending ? (
        <StateBlock
          variant="warning"
          title="Revisa las notas de tu carrito"
          description="Al recargar se descartaron las notas de cocina. Puedes volver a ingresarlas configurando el producto."
          actionLabel="Continuar sin las notas omitidas"
          onAction={actions.acknowledgeOmittedNotes}
        />
      ) : null}

      {branchStatusKnown && !selectedBranchOpen ? (
        <div className="pm-branch-hours-alert" role="status">
          <span className="pm-branch-hours-alert__icon" aria-hidden="true">
            <i className="bi bi-clock-history" />
          </span>
          <div className="pm-branch-hours-alert__copy">
            <strong>Pedidos cerrados por ahora</strong>
            <span>{branchClosedReason}. Puedes revisar el menú y preparar tu pedido.</span>
          </div>
        </div>
      ) : null}

      {syncWarning ? (
        <StateBlock
          variant="warning"
          title="Catálogo sin verificar"
          description={syncWarning}
          actionLabel="Reintentar"
          onAction={() => reloadCatalog()}
        />
      ) : null}

      <div className="pm-category-content" ref={catalogAnchorRef}>
        {categorySwitching ? (
          <div className="pm-category-switch-loader" role="status" aria-label="Cargando categoria">
            <div className="pm-category-switch-loader__ring" aria-hidden="true">
              <img src={jonnysLogo} alt="" className="pm-category-switch-loader__logo" />
            </div>
          </div>
        ) : null}

        {!loading && !isCatalogLanding && stats.allFilteredSoldOut ? (
          <StateBlock
            variant="warning"
            title="Todo agotado por ahora"
            description="Prueba otra categoria o vuelve en unos minutos."
          />
        ) : null}

        {!loading && !isCatalogLanding && !filteredProducts.length ? (
          <StateBlock
            variant="empty"
            title={selectedCategory === 'all' ? 'Sin elementos disponibles' : 'Sin resultados'}
            description={
              selectedCategory === 'all'
                ? 'No hay elementos del menu disponibles para ordenar en este momento.'
                : 'No encontramos elementos disponibles en esta categoria.'
            }
            actionLabel="Ver todo"
            onAction={() => {
              handleSelectCategory('all');
            }}
          />
        ) : null}

        {hasVisibleProducts ? (
          <PremiumProductSection
            categoryTitle={activeCategoryLabel}
            filteredProducts={filteredProducts}
            recentlyAddedId={recentlyAddedId}
            cartQuantityByDetail={cartQuantityByDetail}
            cartItems={cartItems}
            total={total}
            branchName={state.selectedBranch?.displayName || state.selectedBranch?.name}
            confirmingOrder={confirmingOrder}
            orderDisabled={orderDisabled}
            orderDisabledReason={orderDisabledReason}
            onAdd={handleCardAdd}
            onIncrease={handleCardIncrease}
            onDecrease={handleCardDecrease}
            onIncreaseLine={increaseItemByLine}
            onDecreaseLine={decreaseItemByLine}
            onRemoveLine={removeItemByLine}
            onConfirmOrder={handleConfirmOrder}
          />
        ) : null}
      </div>

      <footer className="pm-public-footer" aria-label="Creditos del sistema">
        <span>© 2026 AVAD SYSTEM</span>
      </footer>

      <PremiumStickyCart
        itemCount={totalItems}
        total={total}
        disabled={totalItems <= 0}
        pulse={cartFabPulse}
        onOpenCart={() => setCartOpen(true)}
      />

      <CartSheet
        open={cartOpen || (confirmingOrder && confirmOriginRef.current === 'cart-sheet')}
        branchName={state.selectedBranch?.displayName || state.selectedBranch?.name}
        items={cartItems}
        total={total}
        disabled={orderDisabled}
        disabledReason={orderDisabledReason}
        onAcknowledgeOmittedNotes={state.omittedNotes && !pending ? actions.acknowledgeOmittedNotes : undefined}
        onCloseOrderAttempt={canManagePendingOrder ? openCloseAttemptConfirmation : undefined}
        onClose={() => setCartOpen(false)}
        onIncrease={increaseItemByLine}
        onDecrease={decreaseItemByLine}
        onRemove={removeItemByLine}
        onConfirm={() => handleConfirmOrder({ keepCartSheetVisible: true })}
        confirming={confirmingOrder}
      />

      <ProductDetailSheet
        open={detailOpen}
        item={detailItem}
        loading={false}
        error=""
        onClose={closeConfigSheet}
        onAdd={handleConfiguredAdd}
      />

      <AuthRequiredModal
        open={authRequired.open}
        message={authRequired.message}
        onLogin={goToLoginFromAuthModal}
        onClose={closeAuthRequiredModal}
      />

      {orderContactContextOpen ? (
        <div className="pm-confirm-modal__backdrop pm-order-context-modal__backdrop" role="presentation">
          <div
            className="pm-confirm-modal pm-order-context-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pm-order-context-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="pm-confirm-modal__icon" aria-hidden="true">
              <i className={`bi ${getOrderTypeIconById(orderType)}`} />
            </div>
            <h2 id="pm-order-context-title" className="pm-confirm-modal__title">
              {orderContactModalTitle}
            </h2>
            <p className="pm-confirm-modal__message">
              {orderContactModalMessage}
            </p>

            <div className="pm-order-type-table pm-order-context-modal__fields">
              {!hasKnownCustomerName ? (
                <label className="pm-order-context-modal__field">
                  <span className="pm-order-context-modal__label">Nombre completo</span>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Ejemplo: Juan Perez"
                    value={orderContactContextDraft.contactName}
                    onChange={(event) =>
                      handleOrderContactContextChange('contactName', event.target.value)
                    }
                  />
                  {orderContactContextErrors.contactName ? (
                    <small className="text-danger">{orderContactContextErrors.contactName}</small>
                  ) : null}
                </label>
              ) : null}

              {!hasKnownCustomerPhone ? (
                <label className="pm-order-context-modal__field">
                  <span className="pm-order-context-modal__label">Telefono de contacto</span>
                  <input
                    type="tel"
                    className="form-control"
                    inputMode="numeric"
                    pattern="[0-9-]*"
                    maxLength={9}
                    placeholder="Ejemplo: 8916-1389"
                    value={formatContactPhoneForInput(orderContactContextDraft.contactPhone)}
                    onChange={(event) =>
                      handleOrderContactContextChange('contactPhone', event.target.value)
                    }
                  />
                  {orderContactContextErrors.contactPhone ? (
                    <small className="text-danger">{orderContactContextErrors.contactPhone}</small>
                  ) : null}
                </label>
              ) : null}

              {!hasKnownCustomerEmail ? (
                <label className="pm-order-context-modal__field">
                  <span className="pm-order-context-modal__label">Correo electronico</span>
                  <input
                    type="email"
                    className="form-control"
                    placeholder="Ejemplo: cliente@correo.com"
                    value={orderContactContextDraft.contactEmail}
                    onChange={(event) =>
                      handleOrderContactContextChange('contactEmail', event.target.value)
                    }
                  />
                  {orderContactContextErrors.contactEmail ? (
                    <small className="text-danger">{orderContactContextErrors.contactEmail}</small>
                  ) : null}
                </label>
              ) : null}

              {orderType === 'delivery' ? (
                <>
                  <label className="pm-order-context-modal__field">
                    <span className="pm-order-context-modal__label">Direccion de entrega</span>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Colonia, calle, casa o punto de entrega"
                      value={orderContactContextDraft.deliveryAddress}
                      onChange={(event) =>
                        handleOrderContactContextChange('deliveryAddress', event.target.value)
                      }
                    />
                    {orderContactContextErrors.deliveryAddress ? (
                      <small className="text-danger">{orderContactContextErrors.deliveryAddress}</small>
                    ) : null}
                  </label>

                  <label className="pm-order-context-modal__field">
                    <span className="pm-order-context-modal__label">Referencia de entrega</span>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Ejemplo: porton negro, frente al parque"
                      value={orderContactContextDraft.deliveryReference}
                      onChange={(event) =>
                        handleOrderContactContextChange('deliveryReference', event.target.value)
                      }
                    />
                    {orderContactContextErrors.deliveryReference ? (
                      <small className="text-danger">{orderContactContextErrors.deliveryReference}</small>
                    ) : null}
                  </label>

                  <label className="pm-order-context-modal__field">
                    <span className="pm-order-context-modal__label">
                      Referencia o comprobante de transferencia
                    </span>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Ejemplo: captura 4582 o transferencia 001245"
                      value={orderContactContextDraft.transferProof}
                      onChange={(event) =>
                        handleOrderContactContextChange('transferProof', event.target.value)
                      }
                    />
                    {orderContactContextErrors.transferProof ? (
                      <small className="text-danger">{orderContactContextErrors.transferProof}</small>
                    ) : null}
                  </label>

                  <small className="pm-order-context-modal__hint">{transferInfoMessage}</small>
                </>
              ) : null}
            </div>

            <div className="pm-confirm-modal__actions pm-order-context-modal__actions">
              <button
                type="button"
                className="btn btn-outline-secondary"
                onClick={closeOrderContactContextModal}
              >
                Seguir viendo menu
              </button>
              <button type="button" className="btn btn-dark" onClick={handleOrderContactContextConfirm}>
                Continuar
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {entrySetupOpen ? (
        <div className="pm-confirm-modal__backdrop pm-entry-setup-modal__backdrop" role="presentation">
          <div
            className="pm-confirm-modal pm-entry-setup-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pm-entry-setup-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="pm-confirm-modal__icon" aria-hidden="true">
              <i className="bi bi-compass" />
            </div>
            <h2 id="pm-entry-setup-title" className="pm-confirm-modal__title">
              SELECCIONE LA SUCURSAL DONDE PEDIRA
            </h2>
            <p className="pm-confirm-modal__message">
              Configure su pedido desde el inicio. Puede cambiar esta informacion luego en la barra superior.
            </p>

            <div className="pm-entry-setup-modal__section">
              <h3 className="pm-entry-setup-modal__section-title">
                <i className="bi bi-geo-alt-fill" aria-hidden="true" />
                <span>Sucursal</span>
              </h3>
              <div className="pm-entry-setup-modal__list" role="listbox" aria-label="Sucursales disponibles">
                {branchesLoading ? (
                  <div className="pm-premium-header__location-menu-state">Cargando sucursales...</div>
                ) : null}

                {!branchesLoading && branchesError ? (
                  <button
                    type="button"
                    className="pm-premium-header__location-menu-item"
                    onClick={() => reloadBranches?.()}
                  >
                    <i className="bi bi-arrow-clockwise" aria-hidden="true" />
                    <span>Reintentar carga</span>
                  </button>
                ) : null}

                {!branchesLoading && !branchesError && branches.length > 0 ? (
                  branches.map((branch) => {
                    const branchNumericId = Number(branch?.id || 0);
                    const isCurrent = Number(entrySetupBranchId || 0) === branchNumericId;
                    return (
                      <button
                        type="button"
                        key={`entry-branch-${branchNumericId}`}
                        className={`pm-premium-header__location-menu-item ${isCurrent ? 'is-current' : ''}`}
                        onClick={() => setEntrySetupBranchId(String(branchNumericId))}
                      >
                        <i className="bi bi-shop" aria-hidden="true" />
                        <span className="pm-entry-setup-modal__item-copy">
                          <strong>{branch.displayName || branch.name || 'Sucursal'}</strong>
                          <small className="pm-entry-setup-modal__item-meta">
                            {branch.statusLabel || (branch?.isOpen ? 'Abierto ahora' : 'Cerrado')}
                          </small>
                        </span>
                      </button>
                    );
                  })
                ) : null}

                {!branchesLoading && !branchesError && branches.length === 0 ? (
                  <div className="pm-premium-header__location-menu-state">No hay sucursales disponibles.</div>
                ) : null}
              </div>
            </div>

            <div className="pm-entry-setup-modal__section">
              <h3 className="pm-entry-setup-modal__section-title">
                <i className="bi bi-house-door-fill" aria-hidden="true" />
                <span>Tipo de pedido</span>
              </h3>
              <div className="pm-entry-setup-modal__list" role="listbox" aria-label="Tipos de pedido">
                {PUBLIC_MENU_ORDER_TYPE_OPTIONS.map((option) => {
                  const isCurrent = option.id === entrySetupOrderType;
                  return (
                    <button
                      type="button"
                      key={`entry-order-${option.id}`}
                      className={`pm-premium-header__location-menu-item ${isCurrent ? 'is-current' : ''}`}
                      onClick={() => setEntrySetupOrderType(option.id)}
                    >
                      <i className={`bi ${getOrderTypeIconById(option.id)}`} aria-hidden="true" />
                      <span className="pm-entry-setup-modal__item-copy">
                        <strong>{option.title}</strong>
                        <small className="pm-entry-setup-modal__item-meta">{option.description}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <p className="pm-entry-setup-modal__note">
              Nota adicional: Podrá cambiar la sucursal o tipo de pedido en los iconos de la barra superior.
            </p>

            <div className="pm-confirm-modal__actions pm-entry-setup-modal__actions">
              <button type="button" className="btn btn-outline-secondary" onClick={handleEntrySetupViewMenu}>
                Ver menú
              </button>
              <button
                type="button"
                className="btn btn-dark"
                onClick={handleEntrySetupContinue}
                disabled={!entrySetupBranchId || !entrySetupOrderType}
              >
                Continuar
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmModal
        open={homeConfirmOpen}
        title="¿Volver al inicio?"
        message="Tienes productos en tu pedido. Si vuelves al inicio, podrías perder tu selección actual."
        cancelLabel="Cancelar"
        confirmLabel="Volver al inicio"
        onCancel={cancelHomeNavigation}
        onConfirm={confirmHomeNavigation}
      />

      <ConfirmModal
        open={closedHoursConfirmOpen && !homeConfirmOpen && !showCloseAttemptConfirmation}
        title="RESTAURANTE CERRADO"
        message={`En este momento no estamos recibiendo pedidos. ${branchClosedReason}. Puedes seguir viendo el menu.`}
        cancelLabel={null}
        confirmLabel="Seguir viendo menu"
        onCancel={continueBrowsingClosedMenu}
        onConfirm={continueBrowsingClosedMenu}
      />

      <ConfirmModal
        open={showCloseAttemptConfirmation && !homeConfirmOpen}
        title="¿Cerrar este intento?"
        message="Si el restaurante ya registró el pedido, verás su número. Si el pedido no existe, el intento se cerrará definitivamente y podrás revisar tu carrito."
        cancelLabel="Seguir verificando"
        confirmLabel="Cerrar intento"
        onCancel={() => setCloseAttemptConfirmation(null)}
        onConfirm={() => {
          setCloseAttemptConfirmation(null);
          void closePendingOrder(closeAttemptConfirmation);
        }}
      />

      <OrderSuccessModal
        open={orderSuccess.open}
        order={orderSuccess.order}
        recovered={orderSuccess.recovered}
        branchName={branches.find((branch) => Number(branch.id) === orderSuccess.attempt?.branchId)?.displayName ||
          (Number(branchId) === orderSuccess.attempt?.branchId ? state.selectedBranch?.name : '')}
        orderTypeLabel={getOrderTypeLabel(orderSuccess.attempt?.orderType)}
        onClose={closeOrderSuccessModal}
      />
    </section>
  );
};

export default CatalogScreen;
