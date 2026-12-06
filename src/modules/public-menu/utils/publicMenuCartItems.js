import {
  calculateRequiredSauces,
  countSelectedSauces,
  getItemAllowedSauces,
  getItemExtraOptions,
  normalizeSelectedSauces
} from './publicMenuItemConfig.js';

const WITHDRAWN_ITEM_REASONS = new Set([
  'ITEM_INACTIVO',
  'RECETA_INACTIVA',
  'RECETA_SIN_ASIGNACION_SUCURSAL'
]);

export const toMoney = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Number(parsed.toFixed(2));
};

export const toPositiveInt = (value, fallback = 1) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
};

export const normalizeLineNote = (value, maxLength = 100) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, maxLength);

const normalizeSelectedExtras = (product, extras = []) => {
  const optionsById = new Map(
    getItemExtraOptions(product).map((extra) => [String(extra.id_extra), extra])
  );
  const requestedIds = [
    ...new Set(
      (Array.isArray(extras) ? extras : [])
        .map((entry) => String(entry?.id_extra || entry || '').trim())
        .filter(Boolean)
    )
  ];

  return requestedIds
    .map((id) => optionsById.get(id))
    .filter(Boolean)
    .map((extra) => ({
      id_extra: String(extra.id_extra),
      codigo: String(extra.codigo || extra.id_extra),
      nombre: String(extra.nombre || 'Extra'),
      precio_adicional: toMoney(extra.precio_adicional || 0)
    }));
};

const buildConfigSignature = ({ extras = [], salsasPorUnidad = [], nota = '' }) => {
  const extrasToken = (Array.isArray(extras) ? extras : [])
    .map((entry) => String(entry?.id_extra || '').trim())
    .filter(Boolean)
    .sort()
    .join('|');

  const saucesToken = normalizeSelectedSauces(salsasPorUnidad)
    .map((entry) => `${entry.id_salsa}:${entry.cantidad}`)
    .join('|');

  // Incluye nota para no mezclar lineas distintas cuando el cliente deja instrucciones.
  const noteToken = normalizeLineNote(nota, 100);
  return `${extrasToken}::${saucesToken}::${noteToken}`;
};

const buildLineKey = ({ idDetalleMenu, configSignature }) =>
  `${Number(idDetalleMenu || 0)}::${String(configSignature || '')}`;

export const buildCartLine = ({ product, quantity = 1, extras = [], salsasPorUnidad = [], nota = '' }) => {
  const idDetalleMenu = Number(product?.id_detalle_menu || 0);
  const safeQuantity = toPositiveInt(quantity, 1);
  const normalizedNote = normalizeLineNote(nota, 100);
  const normalizedExtras = normalizeSelectedExtras(product, extras);
  const normalizedSauces = normalizeSelectedSauces(salsasPorUnidad);
  const extrasAmountPerUnit = toMoney(normalizedExtras.reduce(
    (sum, extra) => sum + Number(extra?.precio_adicional || 0),
    0
  ));
  const precioBase = Number(product?.precio?.final || 0);
  const precioUnitario = toMoney(precioBase + extrasAmountPerUnit);
  const subtotal = toMoney(precioUnitario * safeQuantity);
  const configSignature = buildConfigSignature({
    extras: normalizedExtras,
    salsasPorUnidad: normalizedSauces,
    nota: normalizedNote
  });

  return {
    line_key: buildLineKey({ idDetalleMenu, configSignature }),
    id_detalle_menu: idDetalleMenu,
    tipo_item: String(product?.tipo_item || 'PRODUCTO'),
    id_item_origen: Number(product?.id_item_base || 0) || null,
    nombre: String(product?.nombre || 'Item sin nombre'),
    cantidad: safeQuantity,
    precio_unitario: precioUnitario,
    subtotal,
    extras: normalizedExtras,
    salsas_por_unidad: normalizedSauces,
    nota: normalizedNote
  };
};

export const recalculateLine = (line, nextQuantity) => {
  const cantidad = toPositiveInt(nextQuantity, 1);
  const precioUnitario = toMoney(line?.precio_unitario || 0);
  return {
    ...line,
    cantidad,
    subtotal: toMoney(precioUnitario * cantidad)
  };
};

export const restoreCartItems = (items) => {
  const seen = new Map();
  return items.map((item) => {
    const extras = item.extras.map((extra) => ({ ...extra, codigo: extra.id_extra, nombre: 'Extra' }));
    const sauces = normalizeSelectedSauces(item.salsas_por_unidad);
    const lineKey = buildLineKey({
      idDetalleMenu: item.id_detalle_menu,
      configSignature: buildConfigSignature({ extras, salsasPorUnidad: sauces })
    });
    const occurrence = seen.get(lineKey) ?? 0;
    seen.set(lineKey, occurrence + 1);
    return recalculateLine({
      ...item,
      line_key: occurrence ? lineKey + ':restored-' + occurrence : lineKey,
      nombre: 'Producto guardado',
      extras,
      salsas_por_unidad: sauces,
      nota: ''
    }, item.cantidad);
  });
};

export const reconcileCartItems = (items, products) => {
  const byId = new Map(products.map((product) => [Number(product.id_detalle_menu), product]));
  const changes = {
    prices: false, withdrawn: false, unavailable: false, quantities: false,
    extras: false, sauces: false, sauceReview: false
  };
  const nextItems = [];
  const configurations = new Map();

  for (const line of items) {
    const product = byId.get(line.id_detalle_menu);
    const availability = product?.disponibilidad;
    const withdrawn = availability?.available === false &&
      (!availability.reasonCode || WITHDRAWN_ITEM_REASONS.has(availability.reasonCode));
    if (!product || withdrawn ||
        product.tipo_item !== line.tipo_item ||
        (line.id_item_origen && Number(product.id_item_base) !== line.id_item_origen)) {
      changes.withdrawn = true;
      continue;
    }
    if (!availability?.available || !Number.isFinite(Number(product.precio?.final)) ||
        Number(product.precio?.final) <= 0) {
      changes.unavailable = true;
      nextItems.push({ ...line, nombre: product.nombre });
      continue;
    }
    if (!Number.isSafeInteger(line.cantidad) || line.cantidad <= 0) {
      changes.quantities = true;
      nextItems.push(line);
      continue;
    }

    const extraIds = new Set(getItemExtraOptions(product).map((extra) => extra.id_extra));
    if (line.extras.some((extra) => !extraIds.has(extra.id_extra))) {
      changes.extras = true;
      continue;
    }

    const saucesById = new Map(getItemAllowedSauces(product).map((sauce) => [sauce.id_salsa, sauce]));
    if (line.salsas_por_unidad.some(({ id_salsa }) => saucesById.get(id_salsa)?.disponible === false)) {
      changes.sauces = true;
      continue;
    }
    if (line.salsas_por_unidad.some(({ id_salsa, cantidad }) => !saucesById.has(id_salsa) ||
        !Number.isSafeInteger(cantidad) || cantidad <= 0)) {
      changes.sauceReview = true;
      nextItems.push({ ...line, nombre: product.nombre });
      continue;
    }

    const nextLine = buildCartLine({
      product,
      quantity: line.cantidad,
      extras: line.extras,
      salsasPorUnidad: line.salsas_por_unidad.map((sauce) => ({
        ...sauce,
        nombre: saucesById.get(sauce.id_salsa).nombre
      })),
      nota: line.nota
    });
    if (nextLine.precio_unitario !== line.precio_unitario ||
        nextLine.extras.some((extra) => extra.precio_adicional !== line.extras.find(
          ({ id_extra }) => id_extra === extra.id_extra
        )?.precio_adicional)) {
      changes.prices = true;
    }
    const group = configurations.get(nextLine.line_key);
    if (group) group.quantity += nextLine.cantidad;
    else configurations.set(nextLine.line_key, { product, quantity: nextLine.cantidad, sauces: nextLine.salsas_por_unidad });
    nextItems.push({ ...nextLine, line_key: line.line_key });
  }

  // El backend agrupa líneas con la misma configuración antes de validar la cantidad de salsas.
  for (const { product, quantity, sauces } of configurations.values()) {
    if (!Number.isSafeInteger(quantity)) {
      changes.quantities = true;
      continue;
    }
    const required = calculateRequiredSauces(product, quantity);
    if (required > 0 && countSelectedSauces(sauces) !== required) changes.sauceReview = true;
  }

  const messages = [
    changes.prices && 'Actualizamos los precios de tu carrito.',
    changes.withdrawn && 'Retiramos productos agotados o que ya no están en el menú.',
    changes.unavailable && 'Hay productos temporalmente no disponibles. Puedes quitarlos o intentar de nuevo.',
    changes.quantities && 'Revisa las cantidades de tu carrito antes de confirmar.',
    changes.extras && 'Retiramos productos con extras que ya no están disponibles. Puedes configurarlos de nuevo.',
    changes.sauces && 'Retiramos productos con salsas que cambiaron. Vuelve a configurarlos.',
    changes.sauceReview && 'Revisa las salsas y las cantidades de tu carrito antes de confirmar.'
  ].filter(Boolean);

  return {
    items: JSON.stringify(nextItems) === JSON.stringify(items) ? items : nextItems,
    messages
  };
};
