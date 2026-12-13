import { useEffect, useState } from 'react';
import { FaImage } from 'react-icons/fa';
import { isSaleBlockedByStock } from '../../../../modules/ventas/utils/ventasStockPolicy';
import { resolveInventarioImageUrl } from '../../../../utils/inventarioImagenes';
import { CATALOG_TABS } from '../hooks/useVentaComposer';

const buildDiscountBadgeLabel = (discount) => {
  if (!discount) return null;
  const type = String(discount.nombre_tipo_descuento || '').toUpperCase();
  const value = Number(discount.valor_descuento ?? 0);
  if (value <= 0) return 'Promo';
  if (type.includes('PORCENTAJE')) return `-${value.toFixed(0)}%`;
  return `L ${value.toFixed(0)} OFF`;
};

const isExplicitlyOutOfStock = (row, isProducto, isExtra = false) => {
  if (isProducto) return isSaleBlockedByStock(row?.cantidad ?? row?.stock_disponible, 1);
  if (isExtra) {
    const unavailableCode = String(row?.codigo_no_disponible || '').trim().toUpperCase();
    return row?.disponible === false && unavailableCode !== 'EXTRA_STOCK_INSUFICIENTE';
  }

  const availabilityFields = [
    row?.disponible,
    row?.es_disponible,
    row?.esta_disponible,
    row?.tiene_stock,
    row?.stock_disponible,
    row?.cantidad_disponible,
    row?.cantidad
  ].filter((value) => value !== null && value !== undefined && value !== '');

  if (availabilityFields.length === 0) return false;
  return availabilityFields.some((value) => {
    if (typeof value === 'boolean') return value === false;
    if (typeof value === 'number') return value <= 0;
    const normalized = String(value).trim().toLowerCase();
    if (['false', 'no', 'agotado', 'sin stock', '0'].includes(normalized)) return true;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed <= 0;
  });
};

const buildResultsLabel = (catalogKey, count) => {
  if (catalogKey === 'DESCUENTOS') return `${count} ${count === 1 ? 'item' : 'items'} con descuento`;
  if (catalogKey === 'RECETAS') return `${count} ${count === 1 ? 'receta' : 'recetas'}`;
  if (catalogKey === 'EXTRAS') return `${count} ${count === 1 ? 'extra' : 'extras'}`;
  return `${count} ${count === 1 ? 'producto' : 'productos'}`;
};

const CATALOG_TAB_ORDER = ['PRODUCTOS', 'RECETAS', 'EXTRAS', 'DESCUENTOS'];
const departmentPriority = (name) => {
  const normalized = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  if (normalized === 'ALITAS') return 0;
  if (normalized === 'COMBOS') return 1;
  return 2;
};

export default function VentaComposerCatalog({
  hidden = false,
  composer,
  catalogLoading,
  catalogStatus = 'idle',
  catalogStatuses = {},
  catalogErrors = {},
  onRetry
}) {
  const [showOutOfStock, setShowOutOfStock] = useState(false);
  const isDiscountCatalog = composer.activeCatalog === 'DESCUENTOS';
  const catalogTabs = (composer.canApplyDiscount
    ? [...CATALOG_TABS, { key: 'DESCUENTOS', label: 'Descuentos', icon: 'bi bi-tags' }]
    : CATALOG_TABS).sort((a, b) => CATALOG_TAB_ORDER.indexOf(a.key) - CATALOG_TAB_ORDER.indexOf(b.key));
  const categoryFilters = composer.activeCatalog === 'PRODUCTOS'
    ? composer.categorias.map((row) => ({ id: row.id_categoria_producto, label: row.nombre_categoria }))
    : composer.activeCatalog === 'RECETAS'
      ? [...composer.tiposDepartamento]
          .sort((a, b) => departmentPriority(a.nombre_tipo_departamento) - departmentPriority(b.nombre_tipo_departamento))
          .map((row) => ({ id: row.id_tipo_departamento, label: row.nombre_tipo_departamento }))
      : [];
  const hasCategoryFilters = ['PRODUCTOS', 'RECETAS'].includes(composer.activeCatalog);
  const discountCatalogRows = Array.isArray(composer.discountCatalogRows)
    ? composer.discountCatalogRows
    : [];
  const visibleDiscountRows = discountCatalogRows.filter(({ kind, row }) => {
    const isProducto = kind === 'PRODUCTO';
    return !isExplicitlyOutOfStock(row, isProducto);
  });
  const hasFilters = isDiscountCatalog
    ? composer.search.trim() !== ''
    : (composer.search.trim() !== '' || composer.activeCategory !== 'all');
  const isExtrasCatalog = composer.activeCatalog === 'EXTRAS';
  const searchPlaceholder = composer.activeCatalog === 'PRODUCTOS'
    ? 'Buscar productos...'
    : composer.activeCatalog === 'RECETAS'
        ? 'Buscar recetas...'
        : isExtrasCatalog
          ? 'Buscar extras...'
        : 'Buscar items con descuento...';

  useEffect(() => {
    if (composer.canApplyDiscount || composer.activeCatalog !== 'DESCUENTOS') return;
    composer.setActiveCatalog('PRODUCTOS');
  }, [composer]);

  const handleClearFilters = () => {
    composer.setSearch('');
    if (hasCategoryFilters) composer.setActiveCategory('all');
  };

  const resolveImageUrl = (row) => {
    const rawUrl = row?.imagen_principal_url || row?.url_imagen || null;
    return rawUrl ? resolveInventarioImageUrl(rawUrl) : null;
  };

  const activeCatalogError = catalogStatus === 'error' ? (() => {
    if (isDiscountCatalog) return catalogErrors.descuentos || null;
    if (isExtrasCatalog && composer.currentCatalogError) {
      return {
        endpoint: '/ventas/catalogos/extras-permitidos',
        status: null,
        message: composer.currentCatalogError
      };
    }
    if (composer.activeCatalog === 'PRODUCTOS') return catalogErrors.productos || null;
    return catalogErrors.recetas || null;
  })() : null;
  const hasNonDiscountCatalogErrors = ['productos', 'recetas']
    .some((key) => catalogStatuses[key] === 'error');
  const visibleCatalogRows = composer.currentCatalogRows.filter((row) => {
    if (isDiscountCatalog) return false;
    const isProducto = composer.activeCatalog === 'PRODUCTOS';
    const isExtra = composer.activeCatalog === 'EXTRAS';
    const isOutOfStock = isExplicitlyOutOfStock(row, isProducto, isExtra);
    return showOutOfStock ? isOutOfStock : !isOutOfStock;
  });
  const outOfStockCount = composer.currentCatalogRows.filter((row) => {
    if (isDiscountCatalog) return false;
    const isProducto = composer.activeCatalog === 'PRODUCTOS';
    const isExtra = composer.activeCatalog === 'EXTRAS';
    return isExplicitlyOutOfStock(row, isProducto, isExtra);
  }).length;

  return (
    <div className="ventas-create-modal__catalog ventas-caja-layout__catalog" hidden={hidden}>
      <div className={`ventas-catalog-navigation ${hasCategoryFilters ? 'has-filters' : ''}`}>
        <div className="ventas-catalog-tabs" aria-label="Catálogos de Caja">
          {catalogTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`ventas-catalog-tab ${composer.activeCatalog === tab.key ? 'is-selected' : ''}`}
              aria-pressed={composer.activeCatalog === tab.key}
              data-testid="ventas-catalog-tab"
              data-catalog-tab={tab.key}
              onClick={() => composer.setActiveCatalog(tab.key)}
            >
              <i className={tab.icon} aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {hasCategoryFilters ? (
          <div className="ventas-catalog-filters" aria-label={composer.activeCatalog === 'PRODUCTOS' ? 'Categorías de productos' : 'Departamentos de recetas'}>
            {categoryFilters.map((category) => {
              const isSelected = String(composer.activeCategory) === String(category.id);
              return (
                <button
                  key={category.id}
                  type="button"
                  className={`ventas-catalog-filter ${isSelected ? 'is-selected' : ''}`}
                  aria-pressed={isSelected}
                  data-testid="ventas-catalog-filter"
                  data-filter-id={category.id}
                  onClick={() => composer.setActiveCategory(String(category.id))}
                >
                  {category.label}
                </button>
              );
            })}
            <button type="button" className={`ventas-catalog-filter ${composer.activeCategory === 'all' ? 'is-selected' : ''}`}
              aria-pressed={composer.activeCategory === 'all'} data-testid="ventas-catalog-filter" data-filter-id="all"
              onClick={() => composer.setActiveCategory('all')}>Todos</button>
          </div>
        ) : null}

        <div className="ventas-catalog__search-wrap">
          <label className="ventas-catalog-search-field">
            <i className="bi bi-search" aria-hidden="true" />
            <span className="visually-hidden">Buscar en {catalogTabs.find((tab) => tab.key === composer.activeCatalog)?.label || 'catálogo'}</span>
            <input
              type="search"
              className="ventas-catalog__search-input"
              placeholder={searchPlaceholder}
              value={composer.search}
              onChange={(event) => composer.setSearch(event.target.value)}
              onKeyDown={composer.handleSearchKeyDown}
            />
          </label>

          {hasFilters ? (
            <button
              type="button"
              className="ventas-catalog__clear-btn"
              onClick={handleClearFilters}
              aria-label="Limpiar busqueda y filtros"
              title="Limpiar busqueda y filtros"
            >
              <i className="bi bi-x-lg" />
            </button>
          ) : null}

        </div>
      </div>

      <div className="ventas-create-modal__results-meta ventas-catalog-results">
        <span>
          {catalogStatus === 'idle'
            ? 'Catalogo pendiente'
            : (composer.currentCatalogLoading || catalogLoading)
            ? 'Cargando catalogo...'
            : buildResultsLabel(composer.activeCatalog, isDiscountCatalog ? visibleDiscountRows.length : visibleCatalogRows.length)}
        </span>
        {!isDiscountCatalog ? (
          <label className="ventas-catalog__stock-toggle">
            <input
              type="checkbox"
              checked={showOutOfStock}
              onChange={(event) => setShowOutOfStock(event.target.checked)}
            />
            <span>Ver agotados</span>
            {outOfStockCount > 0 && !showOutOfStock ? <small>{outOfStockCount}</small> : null}
          </label>
        ) : (
          <span className="ventas-catalog-results__hint">Solo se muestran items con descuento aplicable</span>
        )}
      </div>
      {activeCatalogError ? (
        <div className="ventas-create-modal__error">
          <span>{`Error en ${activeCatalogError.endpoint}${activeCatalogError.status ? ` (HTTP ${activeCatalogError.status})` : ''}: ${activeCatalogError.message}`}</span>
          <button type="button" className="btn btn-sm btn-outline-danger ms-2" onClick={onRetry}>
            Reintentar
          </button>
        </div>
      ) : null}
      {!isDiscountCatalog && !activeCatalogError && hasNonDiscountCatalogErrors ? (
        <div className="ventas-create-modal__error">
          Algunos catalogos auxiliares no cargaron. Productos y recetas disponibles siguen habilitados.
        </div>
      ) : null}

      {isDiscountCatalog ? (
        <div className="ventas-discounts-panel">
          {catalogStatus === 'idle' ? null : catalogLoading ? (
            <div className="ventas-create-modal__empty ventas-discounts-panel__empty">
              <span className="spinner-border spinner-border-sm" aria-hidden="true" />
              <span>Cargando descuentos...</span>
            </div>
          ) : visibleDiscountRows.length === 0 ? (
            <div className="ventas-create-modal__empty ventas-discounts-panel__empty">
              <i className="bi bi-tags" />
              <span>No hay productos o recetas con descuentos aplicables para esta sucursal.</span>
            </div>
          ) : (
            <>
              <div className="ventas-discounts-panel__summary">
                <span>Promociones disponibles</span>
                <strong>{buildResultsLabel('DESCUENTOS', visibleDiscountRows.length)}</strong>
              </div>
              <div className="ventas-create-modal__products ventas-catalog-grid">
                {visibleDiscountRows.map(({ kind, row, discount }) => {
                  const isProducto = kind === 'PRODUCTO';
                  const itemId = isProducto ? row.id_producto : row.id_receta;
                  const itemName = isProducto ? row.nombre_producto : row.nombre_receta;
                  const imageSrc = resolveImageUrl(row);
                  const precio = Number(row.precio || 0);
                  const stockDisponible = isProducto ? Number(row.cantidad ?? 0) : null;
                  const badgeLabel = buildDiscountBadgeLabel(discount);
                  const discountAddOptions = { discount };
                  return (
                    <div
                      key={`DESCUENTO-${kind}-${itemId}`}
                      className="vcp-card ventas-catalog-card-compact ventas-catalog-card-compact--discount"
                      role="group" tabIndex={0} aria-label={`Tarjeta ${itemName} con descuento`}
                      onClick={() => composer.addCatalogItem(kind, row, [], discountAddOptions)}
                      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); composer.addCatalogItem(kind, row, [], discountAddOptions); } }}
                      data-testid="ventas-catalog-card"
                      data-catalog-kind={kind}
                      data-catalog-id={itemId}
                      data-catalog-name={itemName}
                      data-catalog-stock={stockDisponible ?? ''}
                    >
                      <div className="vcp-card__media">
                        {badgeLabel ? (
                          <span className="vcp-card__discount-badge">{badgeLabel}</span>
                        ) : null}
                        {imageSrc ? (
                          <img
                            src={imageSrc}
                            alt={itemName}
                            className="vcp-card__image"
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={(event) => {
                              event.currentTarget.style.display = 'none';
                              const next = event.currentTarget.nextElementSibling;
                              if (next) next.classList.remove('d-none');
                            }}
                          />
                        ) : null}
                        <div className={`vcp-card__placeholder ${imageSrc ? 'd-none' : ''}`}>
                          <FaImage className="vcp-card__placeholder-icon" />
                        </div>
                      </div>

                      <div className="vcp-card__body">
                        <div className="vcp-card__meta-row">
                          <span className="vcp-card__kind">{kind}</span>
                          <span className="ventas-discount-chip">{discount.nombre_descuento}</span>
                        </div>
                        <h6 className="vcp-card__name" title={itemName}>{itemName}</h6>

                        <div className="vcp-card__stock">
                          {isProducto ? `Disponible: ${stockDisponible}` : 'Receta con descuento'}
                        </div>

                        <div className="vcp-card__footer">
                          <span className="vcp-card__price">L. {precio.toFixed(2)}</span>

                          <button
                            type="button"
                            className="vcp-card__add-btn"
                            data-testid="ventas-catalog-add"
                            onClick={(event) => {
                              event.stopPropagation();
                              composer.addCatalogItem(kind, row, [], discountAddOptions);
                            }}
                            aria-label={`Agregar ${itemName} con descuento`}
                          >
                            Agregar +
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      ) : (
      <div className="ventas-create-modal__products ventas-catalog-grid">
        {catalogStatus === 'idle' ? null : (composer.currentCatalogLoading || catalogLoading) ? (
          <div className="ventas-create-modal__empty">
            <span className="spinner-border spinner-border-sm" aria-hidden="true" />
            <span>Cargando catalogo...</span>
          </div>
        ) : visibleCatalogRows.length === 0 ? (
          <div className="ventas-create-modal__empty">
            <i className="bi bi-search" />
            <span>
              {activeCatalogError
                ? 'No se pudo cargar este catalogo por un error de servidor/permisos.'
                : showOutOfStock
                  ? 'No hay items agotados para ese filtro.'
                : outOfStockCount > 0
                  ? 'Solo hay items agotados para ese filtro.'
                  : composer.activeCatalog === 'PRODUCTOS'
                    ? 'No hay productos.'
                    : 'No hay resultados para ese filtro.'}
            </span>
          </div>
        ) : (
          visibleCatalogRows.map((row) => {
            const isProducto = composer.activeCatalog === 'PRODUCTOS';
            const isExtra = composer.activeCatalog === 'EXTRAS';
            const kind = isProducto ? 'PRODUCTO' : isExtra ? 'ITEM' : 'RECETA';
            const itemId = isProducto ? row.id_producto : isExtra ? row.id_extra : row.id_receta;
            const itemName = isProducto ? row.nombre_producto : isExtra ? row.nombre : row.nombre_receta;
            const imageSrc = resolveImageUrl(row);
            const precio = Number(row.precio || 0);
            const stockDisponible = isProducto ? Number(row.cantidad ?? 0) : null;
            const isOutOfStock = isExplicitlyOutOfStock(row, isProducto, isExtra);
            const isStockWarning = isExtra && String(row?.codigo_no_disponible || '').trim().toUpperCase() === 'EXTRA_STOCK_INSUFICIENTE';
            const badgeDiscount = composer.getBestCatalogDiscount(kind, row);
            const badgeLabel = buildDiscountBadgeLabel(badgeDiscount);

            return (
              <div
                key={`${composer.activeCatalog}-${itemId}`}
                className={`vcp-card ventas-catalog-card-compact ${isOutOfStock ? 'is-out-of-stock' : ''}`}
                role="group" tabIndex={isOutOfStock ? -1 : 0} aria-disabled={isOutOfStock} aria-label={`Tarjeta ${itemName}`}
                onClick={() => {
                  if (isOutOfStock) return;
                  composer.addCatalogItem(kind, row);
                }}
                onKeyDown={(event) => { if (!isOutOfStock && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); composer.addCatalogItem(kind, row); } }}
                data-testid="ventas-catalog-card"
                data-catalog-kind={kind}
                data-catalog-id={itemId}
                data-catalog-name={itemName}
                data-catalog-stock={stockDisponible ?? ''}
              >
                <div className="vcp-card__media">
                  {badgeLabel ? (
                    <span className="vcp-card__discount-badge">{badgeLabel}</span>
                  ) : null}
                  {imageSrc ? (
                    <img
                      src={imageSrc}
                      alt={itemName}
                      className="vcp-card__image"
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={(event) => {
                        event.currentTarget.style.display = 'none';
                        const next = event.currentTarget.nextElementSibling;
                        if (next) next.classList.remove('d-none');
                      }}
                    />
                  ) : null}
                  <div className={`vcp-card__placeholder ${imageSrc ? 'd-none' : ''}`}>
                    <FaImage className="vcp-card__placeholder-icon" />
                  </div>
                </div>

                <div className="vcp-card__body">
                        <div className="vcp-card__meta-row">
                          <span className="vcp-card__kind">{isExtra ? 'EXTRA' : kind}</span>
                        </div>
                  <h6 className="vcp-card__name" title={itemName}>{itemName}</h6>

                  {isProducto ? (
                    <div className={`vcp-card__stock ${isOutOfStock ? 'is-empty' : ''}`}>
                      {isOutOfStock ? 'Agotado' : `Disponible: ${stockDisponible}`}
                    </div>
                  ) : (
                    <div className={`vcp-card__stock ${isOutOfStock ? 'is-empty' : ''}`}>
                      {isStockWarning ? 'Stock bajo' : isOutOfStock ? 'Agotado' : isExtra ? 'Extra independiente' : 'Preparacion de cocina'}
                    </div>
                  )}

                  <div className="vcp-card__footer">
                    <span className="vcp-card__price">L. {precio.toFixed(2)}</span>

                    <button
                      type="button"
                      className="vcp-card__add-btn"
                      data-testid="ventas-catalog-add"
                      onClick={(event) => {
                        event.stopPropagation();
                        if (isOutOfStock) return;
                        composer.addCatalogItem(kind, row);
                      }}
                      aria-label={`Agregar ${itemName}`}
                      disabled={isOutOfStock}
                    >
                      {isOutOfStock ? 'Sin stock' : 'Anadir +'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
      )}
    </div>
  );
}
