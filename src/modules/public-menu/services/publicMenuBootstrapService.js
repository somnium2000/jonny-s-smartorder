import { apiFetch } from '../../../services/api';
import { getBranchUiMeta } from '../config/publicBranchesUi';
import { API_URL } from '../../../utils/constants';

const CATALOG_CACHE_TTL_MS = 20_000;
const catalogCache = new Map();
let catalogRefreshSequence = 0;
const PUBLIC_ORDER_TYPES = new Set(['dine-in', 'pickup', 'delivery']);
const CARRUSEL_CONTACT_STORAGE_KEY = 'pm_carrusel_contact_phones_v1';
const DEFAULT_CARRUSEL_CONTACT_PHONES = Object.freeze({
  primary: '',
  secondary: '',
  whatsapp: ''
});
const SUPABASE_PUBLIC_BUCKET = 'jonnys-assets';
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const LEGACY_GOOGLE_IMAGE_RE = /(?:drive\.google\.com|drive\.usercontent\.google\.com|googleusercontent\.com)/i;

const toPositiveIntOrNull = (value) => {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

const assertValidBranchId = (idSucursal) => {
  if (!toPositiveIntOrNull(idSucursal)) {
    throw new Error('La sucursal seleccionada no es valida. Vuelve a seleccionar una sucursal.');
  }
};

const assertValidOrderType = (orderType) => {
  const normalized = String(orderType || '').trim().toLowerCase();
  if (!normalized || !PUBLIC_ORDER_TYPES.has(normalized)) {
    throw new Error('El tipo de pedido no es valido. Selecciona nuevamente como deseas ordenar.');
  }
  return normalized;
};

// Construye querystring segura evitando repetir concatenacion manual.
const withQueryParams = (endpoint, params = {}) => {
  const searchParams = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value === null || value === undefined || value === '') return;
    searchParams.set(key, String(value));
  });

  const query = searchParams.toString();
  return query ? `${endpoint}?${query}` : endpoint;
};

const buildCatalogCacheKey = ({ idSucursal, orderType }) =>
  `${Number(idSucursal) || 0}::${String(orderType || 'na').trim().toLowerCase()}`;

const readValidCatalogCache = (key) => {
  const entry = catalogCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt > Date.now() && entry.data) return entry.data;
  return null;
};

const resolvePublicImageUrl = (rawUrl) => {
  const normalized = String(rawUrl || '').trim();
  if (!normalized) return '';
  if (LEGACY_GOOGLE_IMAGE_RE.test(normalized)) return '';

  if (/^(https?:)?\/\//i.test(normalized) || normalized.startsWith('blob:') || normalized.startsWith('data:')) {
    return normalized;
  }

  if (normalized.startsWith(`${SUPABASE_PUBLIC_BUCKET}/`) && SUPABASE_URL) {
    return `${SUPABASE_URL.replace(/\/+$/, '')}/storage/v1/object/public/${normalized}`;
  }

  const base = String(API_URL || '').replace(/\/+$/, '');
  const path = normalized.startsWith('/') ? normalized : `/${normalized}`;
  return `${base}${path}`;
};

const normalizeTimeValue = (value) => {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '';
  return `${match[1].padStart(2, '0')}:${match[2]}`;
};

const formatTimeLabel = (value) => {
  const normalized = normalizeTimeValue(value);
  if (!normalized) return '';
  const [hourText, minuteText] = normalized.split(':');
  const hour = Number(hourText);
  if (!Number.isFinite(hour)) return normalized;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 || 12;
  return `${hour12}:${minuteText} ${suffix}`;
};

const buildScheduleLabel = ({ opensAt, closesAt, fallback }) => {
  const openLabel = formatTimeLabel(opensAt);
  const closeLabel = formatTimeLabel(closesAt);
  if (openLabel && closeLabel) return `${openLabel} - ${closeLabel}`;
  return fallback || 'Horario no configurado';
};

const toBranchBoolean = (value, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || value === false) return value;
  if (value === 1 || value === '1') return true;
  if (value === 0 || value === '0') return false;

  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;

  return fallback;
};

// Normaliza estructura de sucursal para componentes de UI.
const normalizeBranch = (raw) => {
  const opensAt = normalizeTimeValue(raw?.opensAt ?? raw?.hora_inicio);
  const closesAt = normalizeTimeValue(raw?.closesAt ?? raw?.hora_final);
  const isActive = toBranchBoolean(raw?.isActive ?? raw?.estado, true);

  const hasSchedule = Boolean(opensAt && closesAt);

  const hasExplicitOpenState =
    raw?.isOpen !== undefined ||
    raw?.is_open !== undefined ||
    raw?.abierto_por_horario !== undefined ||
    raw?.acceptsOrders !== undefined ||
    raw?.accepts_orders !== undefined;

  const explicitOpenValue =
    raw?.isOpen ??
    raw?.is_open ??
    raw?.abierto_por_horario ??
    raw?.acceptsOrders ??
    raw?.accepts_orders;

  const isOpen = isActive && (
    hasExplicitOpenState ? toBranchBoolean(explicitOpenValue, true) : true
  );

  const schedule = buildScheduleLabel({
    opensAt,
    closesAt,
    fallback: raw?.horario || raw?.schedule || ''
  });

  const acceptsOrders = isActive && toBranchBoolean(
    raw?.acceptsOrders ?? raw?.accepts_orders,
    isOpen
  );

  return {
    id: Number(raw?.id_sucursal ?? raw?.id),
    name: raw?.nombre_sucursal || raw?.name || 'Sucursal',
    address: raw?.direccion || raw?.address || 'Direccion no disponible',
    whatsapp:
      String(
        raw?.whatsapp ??
        raw?.telefono_whatsapp ??
        raw?.telefono ??
        raw?.phone ??
        ''
      ).trim(),
    transferAccount:
      String(
        raw?.cuenta_transferencia ??
        raw?.cuenta_bancaria ??
        raw?.numero_cuenta ??
        ''
      ).trim(),
    schedule,
    etaMinutes: raw?.tiempo_entrega || raw?.etaMinutes || '20-30 min',
    imageUrl: resolvePublicImageUrl(raw?.url_imagen || raw?.imageUrl || ''),
    isActive,
    isOpen,
    acceptsOrders,
    opensAt,
    closesAt,
    statusLabel:
      raw?.statusLabel ||
      raw?.status_label ||
      (isOpen ? (hasSchedule ? 'Abierto ahora' : 'Disponible') : 'Cerrado'),
    closedReason:
      raw?.closedReason ||
      raw?.closed_reason ||
      (isOpen ? '' : `Disponible de ${schedule}`)
  };
};

const normalizeBranchWithUi = (raw) => {
  const base = normalizeBranch(raw);
  const ui = getBranchUiMeta({
    id: base.id,
    name: base.name,
    address: base.address,
    imageUrl: base.imageUrl,
    slug: raw?.slug
  });

  return {
    ...base,
    // Regla de negocio: el nombre de sucursal visible al cliente debe venir de BD.
    // Solo usamos `ui` para fallback de slug/foto cuando faltan en la data real.
    slug: String(raw?.slug || ui.slug || '').trim(),
    // Priorizamos imagen de BD/API; el asset local queda como respaldo visual.
    imageUrl: base.imageUrl || ui.foto || '',
    // Preferimos telefono real de API y dejamos config UI como fallback por sucursal.
    whatsapp: base.whatsapp || String(ui?.whatsapp || '').trim(),
    // Preferimos cuenta real de API y dejamos config UI como fallback por sucursal.
    transferAccount: base.transferAccount || String(ui?.cuenta_transferencia || '').trim(),
    displayName: base.name
  };
};

// Normaliza metadata del menu vigente para uso interno del flujo.
const normalizeMenu = (raw) => ({
  idMenuVigente: Number(raw?.id_menu_vigente ?? 0) || null,
  idMenu: Number(raw?.id_menu ?? 0) || null,
  idSucursal: Number(raw?.id_sucursal ?? 0) || null,
  nombreMenu: raw?.nombre_menu || 'Menu',
  descripcionMenu: raw?.descripcion_menu || '',
  fechaInicio: raw?.fecha_inicio || null,
  nombreSucursal: raw?.nombre_sucursal || ''
});

const isCatalogMoney = (price) => {
  const amount = typeof price === 'string' && price.trim() ? Number(price) : price;
  return Number.isFinite(amount) && amount >= 0;
};

const isOptionalCatalogList = (value, validate) =>
  value === undefined || (Array.isArray(value) && value.every(validate));

const isCatalogExtra = (extra) =>
  typeof extra?.id_extra === 'string' && Boolean(extra.id_extra.trim()) &&
  isCatalogMoney(extra.precio_adicional);

const isCatalogSauce = (sauce) =>
  Boolean(toPositiveIntOrNull(sauce?.id_salsa)) &&
  (sauce.disponible === undefined || typeof sauce.disponible === 'boolean');

const isCatalogSauceRule = (rule) =>
  Number.isSafeInteger(rule?.min_unidades) && rule.min_unidades >= 0 &&
  (rule.max_unidades == null ||
    (Number.isSafeInteger(rule.max_unidades) && rule.max_unidades >= rule.min_unidades)) &&
  Number.isSafeInteger(rule.salsas_requeridas) && rule.salsas_requeridas >= 0;

const isCatalogSauceComponent = (component) =>
  Boolean(toPositiveIntOrNull(component?.id_receta)) &&
  (component.multiplicador === undefined || Boolean(toPositiveIntOrNull(component.multiplicador))) &&
  (component.unidades_base === undefined || Boolean(toPositiveIntOrNull(component.unidades_base))) &&
  isOptionalCatalogList(component.reglas, isCatalogSauceRule) &&
  isOptionalCatalogList(component.salsas_permitidas, isCatalogSauce);

const isCatalogItemVerifiable = (item) => {
  const originId = toPositiveIntOrNull(item?.id_item_base);
  if (!toPositiveIntOrNull(item?.id_detalle_menu) || !originId ||
      (item.tipo_item !== 'PRODUCTO' && item.tipo_item !== 'RECETA')) return false;

  const relatedId = item.tipo_item === 'PRODUCTO' ? item.id_producto : item.id_receta;
  const available = item.disponibilidad?.available;
  return (relatedId == null || toPositiveIntOrNull(relatedId) === originId) &&
    (available === false || (available === true && isCatalogMoney(item.precio?.final))) &&
    isOptionalCatalogList(item.extras_opciones, isCatalogExtra) &&
    isOptionalCatalogList(item.salsas_permitidas, isCatalogSauce) &&
    isOptionalCatalogList(item.salsas_componentes, isCatalogSauceComponent);
};

// Normaliza item del catalogo publico con su trazabilidad por id_detalle_menu.
const normalizeCatalogItem = (raw) => ({
  id_detalle_menu: Number(raw?.id_detalle_menu),
  tipo_item: raw?.tipo_item || 'PRODUCTO',
  id_item_base: Number(raw?.id_item_base ?? 0) || null,
  id_producto: raw?.id_producto ? Number(raw.id_producto) : null,
  id_receta: raw?.id_receta ? Number(raw.id_receta) : null,
  nombre: raw?.nombre || 'Item sin nombre',
  descripcion: raw?.descripcion || '',
  categoria: {
    id_tipo_departamento: raw?.categoria?.id_tipo_departamento ?? null,
    nombre: raw?.categoria?.nombre || 'Sin categoria',
    nombre_producto: raw?.categoria?.nombre_producto || ''
  },
  imagen_url: resolvePublicImageUrl(raw?.imagen_url || ''),
  precio: {
    base: raw?.precio?.base ?? null,
    public: raw?.precio?.public ?? null,
    final: raw?.precio?.final ?? null
  },
  disponibilidad: {
    available: Boolean(raw?.disponibilidad?.available),
    reasonCode: raw?.disponibilidad?.reasonCode || null,
    message: raw?.disponibilidad?.message || ''
  },
  extras_opciones: Array.isArray(raw?.extras_opciones)
    ? raw.extras_opciones.map((extra) => ({
      id_extra: String(extra?.id_extra || '').trim(),
      codigo: String(extra?.codigo || '').trim(),
      nombre: String(extra?.nombre || 'Extra').trim(),
      precio_adicional: Number(extra?.precio_adicional || 0)
    }))
    : [],
  salsas_componentes: Array.isArray(raw?.salsas_componentes)
    ? raw.salsas_componentes.map((component) => ({
      id_receta: Number(component?.id_receta || 0) || null,
      nombre_receta: String(component?.nombre_receta || ''),
      multiplicador: Math.max(1, Number(component?.multiplicador || 1)),
      unidades_base: Math.max(1, Number(component?.unidades_base || 1)),
      salsas_permitidas: Array.isArray(component?.salsas_permitidas)
        ? component.salsas_permitidas.map((sauce) => ({
          id_salsa: Number(sauce?.id_salsa || 0) || null,
          nombre: String(sauce?.nombre || 'Salsa'),
          nivel_picante: Number(sauce?.nivel_picante || 0),
          orden: Number(sauce?.orden || 0),
          disponible: Boolean(sauce?.disponible ?? true)
        }))
        : [],
      reglas: Array.isArray(component?.reglas)
        ? component.reglas.map((rule) => ({
          id_regla: Number(rule?.id_regla || 0) || null,
          min_unidades: Number(rule?.min_unidades || 0),
          max_unidades:
            rule?.max_unidades === null || rule?.max_unidades === undefined
              ? null
              : Number(rule.max_unidades),
          salsas_requeridas: Number(rule?.salsas_requeridas || 0)
        }))
        : []
    }))
    : [],
  salsas_permitidas: Array.isArray(raw?.salsas_permitidas)
    ? raw.salsas_permitidas.map((sauce) => ({
      id_salsa: Number(sauce?.id_salsa || 0) || null,
      nombre: String(sauce?.nombre || 'Salsa'),
      nivel_picante: Number(sauce?.nivel_picante || 0),
      orden: Number(sauce?.orden || 0),
      disponible: Boolean(sauce?.disponible ?? true)
    }))
    : [],
  salsas_requiere_seleccion: Boolean(raw?.salsas_requiere_seleccion),
  salsas_requeridas_base: Number(raw?.salsas_requeridas_base || 0),
  visible: Boolean(raw?.visible ?? true),
  orden: Number(raw?.orden || 0)
});

const normalizeCarruselContactPhones = (value) => {
  if (!value || typeof value !== 'object') return { ...DEFAULT_CARRUSEL_CONTACT_PHONES };
  return {
    primary: String(value.primary || value.telefono_principal || value.phone_primary || '').trim(),
    secondary: String(value.secondary || value.telefono_secundario || value.phone_secondary || '').trim(),
    whatsapp: String(value.whatsapp || value.telefono_whatsapp || '').trim()
  };
};

const hasAnyCarruselContactPhone = (value = {}) =>
  Boolean(
    String(value?.primary || '').trim() ||
      String(value?.secondary || '').trim() ||
      String(value?.whatsapp || '').trim()
  );

const readCarruselContactPhonesCache = () => {
  if (typeof window === 'undefined') return { ...DEFAULT_CARRUSEL_CONTACT_PHONES };
  try {
    const raw = window.localStorage.getItem(CARRUSEL_CONTACT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CARRUSEL_CONTACT_PHONES };
    return normalizeCarruselContactPhones(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CARRUSEL_CONTACT_PHONES };
  }
};

// Servicio API real del modulo public-menu (sin mocks).
export const publicMenuBootstrapService = {
  // Lista sucursales publicas.
  async getBranches() {
    const response = await apiFetch('/api/public-menu/sucursales', 'GET', null, { noCache: true });
    const rows = Array.isArray(response?.data) ? response.data : [];
    return rows
      .map(normalizeBranchWithUi)
      .filter((branch) => Number.isInteger(branch.id) && branch.id > 0);
  },

  // Obtiene configuracion global del carrusel hero (persistida en backend).
  async getHeroCarouselConfig() {
    const response = await apiFetch('/api/public-menu/carrusel-config', 'GET', null, { noCache: true });
    const payload = response?.data;
    if (!payload || typeof payload !== 'object') {
      const cachedPhones = readCarruselContactPhonesCache();
      return {
        byBranch: {},
        customByBranch: {},
        contactPhones: cachedPhones
      };
    }

    const remoteContactPhones = normalizeCarruselContactPhones(payload.contactPhones || payload);
    const contactPhones = hasAnyCarruselContactPhone(remoteContactPhones)
      ? remoteContactPhones
      : readCarruselContactPhonesCache();

    return {
      byBranch: payload.byBranch && typeof payload.byBranch === 'object' ? payload.byBranch : {},
      customByBranch:
        payload.customByBranch && typeof payload.customByBranch === 'object' ? payload.customByBranch : {},
      contactPhones
    };
  },

  // Obtiene menu vigente de la sucursal seleccionada.
  async getBranchActiveMenu(idSucursal) {
    assertValidBranchId(idSucursal);

    const response = await apiFetch(
      `/api/public-menu/sucursales/${idSucursal}/menu-vigente`,
      'GET',
      null,
      { noCache: true }
    );

    return response?.data ? normalizeMenu(response.data) : null;
  },

  isLatestCatalog({ menu, orderType, items }) {
    const current = readValidCatalogCache(buildCatalogCacheKey({ idSucursal: menu.idSucursal, orderType }));
    return Boolean(current && current.items === items);
  },

  // Obtiene catalogo real publicado para sucursal/tipo de pedido.
  async getCatalog({ idSucursal, orderType, forceRefresh = false, forConfirmation = false }) {
    assertValidBranchId(idSucursal);
    const normalizedOrderType = assertValidOrderType(orderType);

    const cacheKey = buildCatalogCacheKey({ idSucursal, orderType: normalizedOrderType });
    const refresh = forceRefresh || forConfirmation;
    if (!refresh) {
      const activeRequest = catalogCache.get(cacheKey)?.inFlight;
      if (activeRequest) return activeRequest;
      const cached = readValidCatalogCache(cacheKey);
      if (cached) return cached;
    }

    const endpoint = withQueryParams('/api/public-menu/catalogo', {
      id_sucursal: idSucursal,
      tipo_pedido: normalizedOrderType,
      confirmacion: forConfirmation ? 1 : null,
      _refresh: refresh ? ++catalogRefreshSequence : null
    });

    const entry = { data: null, expiresAt: 0, inFlight: null };
    entry.inFlight = (async () => {
      const response = await apiFetch(endpoint, 'GET', null, { noCache: refresh });
      if (catalogCache.get(cacheKey) !== entry) {
        throw new Error('Hay una consulta de catálogo más reciente.');
      }
      const payload = response?.data;
      const menu = payload?.menu;
      if (response?.ok === true && menu === null) {
        throw new Error('Esta sucursal no tiene menú disponible en este momento.');
      }
      if (response?.ok !== true || !toPositiveIntOrNull(menu?.id_menu) ||
          !toPositiveIntOrNull(menu?.id_menu_vigente) ||
          toPositiveIntOrNull(menu?.id_sucursal) !== Number(idSucursal) ||
          payload.tipo_pedido !== normalizedOrderType ||
          !Array.isArray(payload.items) ||
          (payload.stats?.total != null && Number(payload.stats.total) !== payload.items.length) ||
          !payload.items.every(isCatalogItemVerifiable) ||
          new Set(payload.items.map((item) => Number(item.id_detalle_menu))).size !== payload.items.length) {
        throw new Error('No pudimos verificar el catálogo de la sucursal.');
      }
      const items = payload.items.map(normalizeCatalogItem);

      const normalizedPayload = {
        menu: normalizeMenu(menu),
        stats: payload?.stats || {
          total: items.length,
          disponibles: items.filter((item) => item.disponibilidad.available).length,
          agotados: items.filter((item) => !item.disponibilidad.available).length
        },
        items
      };

      entry.data = normalizedPayload;
      entry.expiresAt = Date.now() + CATALOG_CACHE_TTL_MS;
      return normalizedPayload;
    })();

    catalogCache.set(cacheKey, entry);

    try {
      return await entry.inFlight;
    } finally {
      if (catalogCache.get(cacheKey) === entry) {
        if (entry.data) entry.inFlight = null;
        else catalogCache.delete(cacheKey);
      }
    }
  },

  // Obtiene detalle real de un item puntual para HU-133.
  async getCatalogItemDetail({ idSucursal, idDetalleMenu }) {
    assertValidBranchId(idSucursal);
    if (!toPositiveIntOrNull(idDetalleMenu)) {
      throw new Error('El item solicitado no es valido. Recarga el menu e intenta nuevamente.');
    }

    const endpoint = withQueryParams(`/api/public-menu/items/${idDetalleMenu}`, {
      id_sucursal: idSucursal
    });

    const response = await apiFetch(endpoint, 'GET', null, { noCache: true });
    const payload = response?.data || {};

    return {
      menu: payload?.menu ? normalizeMenu(payload.menu) : null,
      item: payload?.item ? normalizeCatalogItem(payload.item) : null
    };
  },

  // Registra pedido publico para que aparezca en Ventas > Pedidos.
  async createOrder(payload) {
    const response = await apiFetch('/api/public-menu/pedidos', 'POST', payload);
    return response?.data || null;
  },

  async recoverOrder({ branchId, key }) {
    const response = await apiFetch('/api/public-menu/pedidos/recuperar', 'POST', {
      id_sucursal: branchId,
      idempotency_key: key
    });
    return response?.data || null;
  },

  async closeOrderAttempt({ branchId, key }) {
    const response = await apiFetch('/api/public-menu/pedidos/cerrar-intento', 'POST', {
      id_sucursal: branchId,
      idempotency_key: key
    });
    return response?.ok === true ? response.data : null;
  }
};
