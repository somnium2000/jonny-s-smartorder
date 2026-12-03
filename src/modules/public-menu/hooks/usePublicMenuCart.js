import { useMemo } from 'react';
import { usePublicMenuFlowStore } from '../store/publicMenuFlowContext';
import { buildCartLine, normalizeLineNote, recalculateLine, toMoney, toPositiveInt } from '../utils/publicMenuCartItems';
import { normalizeSelectedSauces } from '../utils/publicMenuItemConfig';

const sumItems = (items) => toMoney(items.reduce((sum, item) => sum + toMoney(item.subtotal), 0));

const isSimpleLine = (line) =>
  (!Array.isArray(line?.extras) || line.extras.length === 0) &&
  (!Array.isArray(line?.salsas_por_unidad) || line.salsas_por_unidad.length === 0);

export const usePublicMenuCart = ({ branch }) => {
  const branchId = Number(branch?.id || 0) || null;
  const branchSlug = String(branch?.slug || '').trim() || null;

  const { state, actions } = usePublicMenuFlowStore();
  const items = state.cartItems;
  const setItems = (update) => actions.updateCart(state.cartRevision, update);

  const addItem = (product, configuration = {}) => {
    const nextLine = buildCartLine({
      product,
      quantity: configuration?.cantidad || 1,
      extras: configuration?.extras,
      salsasPorUnidad: configuration?.salsasPorUnidad,
      nota: configuration?.nota
    });

    if (!nextLine.id_detalle_menu) return;

    setItems((current) => {
      const index = current.findIndex((line) => line?.line_key === nextLine.line_key);
      if (index === -1) return [...current, nextLine];

      const copy = [...current];
      const previous = copy[index];
      const quantity = toPositiveInt(previous?.cantidad, 1) + toPositiveInt(nextLine.cantidad, 1);
      copy[index] = recalculateLine(previous, quantity);
      return copy;
    });
  };

  const increaseItemByLine = (lineKey) => {
    const safeLineKey = String(lineKey || '').trim();
    if (!safeLineKey) return;

    setItems((current) =>
      current.map((line) => {
        if (String(line?.line_key || '') !== safeLineKey) return line;
        return recalculateLine(line, toPositiveInt(line?.cantidad, 1) + 1);
      })
    );
  };

  const decreaseItemByLine = (lineKey) => {
    const safeLineKey = String(lineKey || '').trim();
    if (!safeLineKey) return;

    setItems((current) =>
      current
        .map((line) => {
          if (String(line?.line_key || '') !== safeLineKey) return line;
          const nextQuantity = toPositiveInt(line?.cantidad, 1) - 1;
          if (nextQuantity <= 0) return null;
          return recalculateLine(line, nextQuantity);
        })
        .filter(Boolean)
    );
  };

  const removeItemByLine = (lineKey) => {
    const safeLineKey = String(lineKey || '').trim();
    if (!safeLineKey) return;

    setItems((current) =>
      current.filter((line) => String(line?.line_key || '') !== safeLineKey)
    );
  };

  // Para cards simples (sin extras/salsas), mantiene UX rapida de +/-.
  const increaseSimpleItem = (product) => {
    const targetId = Number(product?.id_detalle_menu || 0);
    if (!targetId) return;

    setItems((current) => {
      const index = current.findIndex(
        (line) => Number(line?.id_detalle_menu || 0) === targetId && isSimpleLine(line)
      );

      if (index === -1) {
        const line = buildCartLine({ product, quantity: 1 });
        return line.id_detalle_menu ? [...current, line] : current;
      }

      const copy = [...current];
      copy[index] = recalculateLine(copy[index], toPositiveInt(copy[index]?.cantidad, 1) + 1);
      return copy;
    });
  };

  const decreaseSimpleItem = (product) => {
    const targetId = Number(product?.id_detalle_menu || 0);
    if (!targetId) return;

    setItems((current) =>
      current
        .map((line) => {
          if (Number(line?.id_detalle_menu || 0) !== targetId || !isSimpleLine(line)) {
            return line;
          }

          const nextQuantity = toPositiveInt(line?.cantidad, 1) - 1;
          if (nextQuantity <= 0) return null;
          return recalculateLine(line, nextQuantity);
        })
        .filter(Boolean)
    );
  };

  const clearCart = () => {
    setItems(() => []);
  };

  const totalItems = useMemo(
    () => items.reduce((sum, item) => sum + toPositiveInt(item?.cantidad, 1), 0),
    [items]
  );

  const total = useMemo(
    () => sumItems(items),
    [items]
  );

  const buildOrderPayload = (validatedItems = items) => ({
    id_sucursal: branchId,
    sucursal_slug: branchSlug,
    origen: 'public-menu',
    items: validatedItems.map((item) => ({
      id_detalle_menu: Number(item.id_detalle_menu || 0) || null,
      tipo_item: item.tipo_item,
      id_item_origen: item.id_item_origen,
      nombre: item.nombre,
      cantidad: toPositiveInt(item.cantidad, 1),
      precio_unitario: toMoney(item.precio_unitario),
      subtotal: toMoney(item.subtotal),
      extras: (Array.isArray(item.extras) ? item.extras : []).map((extra) => ({
        id_extra: String(extra?.id_extra || '').trim()
      })).filter((extra) => extra.id_extra),
      salsas_por_unidad: normalizeSelectedSauces(item.salsas_por_unidad),
      nota: normalizeLineNote(item?.nota, 100)
    })),
    total: sumItems(validatedItems)
  });

  return {
    items,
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
  };
};
