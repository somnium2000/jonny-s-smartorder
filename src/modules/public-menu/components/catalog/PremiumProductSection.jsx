import { useRef, useState, useSyncExternalStore } from 'react';
import StateBlock from '../feedback/StateBlock';
import CategoryHeader from './CategoryHeader';
import MenuProductGrid from './MenuProductGrid';
import OrderSummaryPanel from './OrderSummaryPanel';
import SearchInput from './SearchInput';

const subscribeToViewport = (onChange) => {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
};

const getPageSize = () => {
  if (window.innerWidth >= 1600) return 12;
  if (window.innerWidth >= 1100) return 9;
  if (window.innerWidth >= 768) return 8;
  return 6;
};

const PremiumProductSection = ({
  categoryTitle = 'Menu',
  filteredProducts = [],
  loading = false,
  searchTerm = '',
  onSearch,
  onShowAll,
  recentlyAddedId = null,
  cartQuantityByDetail = new Map(),
  cartItems = [],
  total = 0,
  itemCount = 0,
  branchName = '',
  orderTypeLabel = '',
  confirmingOrder = false,
  orderDisabled = false,
  orderDisabledReason = '',
  onAdd,
  onIncrease,
  onDecrease,
  onIncreaseLine,
  onDecreaseLine,
  onRemoveLine,
  onConfirmOrder
}) => {
  const [page, setPage] = useState(1);
  const resultsRef = useRef(null);
  const searchRef = useRef(null);
  const pageSize = useSyncExternalStore(subscribeToViewport, getPageSize, () => 6);
  const pageCount = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * pageSize;
  const end = Math.min(start + pageSize, filteredProducts.length);
  const visibleProducts = filteredProducts.slice(start, end);
  const pageNumbers = pageCount <= 5
    ? Array.from({ length: pageCount }, (_, index) => index + 1)
    : [...new Set([1, Math.max(2, currentPage - 1), currentPage, Math.min(pageCount - 1, currentPage + 1), pageCount])]
      .sort((left, right) => left - right);

  const changeSearch = (term) => {
    setPage(1);
    resultsRef.current?.scrollTo({ top: 0 });
    onSearch?.(term);
  };

  const clearSearch = () => {
    changeSearch('');
    searchRef.current?.focus();
  };

  const changePage = (nextPage) => {
    setPage(nextPage);
    const results = resultsRef.current;
    if (!results) return;
    if (getComputedStyle(results).overflowY === 'auto') {
      results.scrollTo({ top: 0 });
    } else {
      results.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    results.focus({ preventScroll: true });
  };

  return (
    <div className="pm-menu-layout">
      <main className="pm-menu-layout__main">
        <CategoryHeader
          title={categoryTitle}
          count={filteredProducts.length}
          availableCount={filteredProducts.filter((item) => item?.disponibilidad?.available).length}
        />
        <div className="pm-menu-layout__toolbar" role="search" aria-label="Buscar por categoría">
          <SearchInput
            inputRef={searchRef}
            value={searchTerm}
            onChange={changeSearch}
            onClear={clearSearch}
            placeholder={`Buscar en ${categoryTitle.toLocaleLowerCase('es')}…`}
            label="Buscar en esta categoría"
          />
          <p>Busca únicamente dentro de la categoría seleccionada.</p>
        </div>
        <div className="pm-menu-layout__results" ref={resultsRef} role="region" aria-label="Catálogo de productos" tabIndex={0}>
          {visibleProducts.length > 0 ? (
            <MenuProductGrid
              products={visibleProducts}
              cartQuantityByDetail={cartQuantityByDetail}
              recentlyAddedId={recentlyAddedId}
              onAdd={onAdd}
              onIncrease={onIncrease}
              onDecrease={onDecrease}
            />
          ) : !loading ? (
            <StateBlock
              variant="empty"
              title="No encontramos productos"
              description="Prueba otro nombre dentro de esta categoría."
              actionLabel={searchTerm ? 'Limpiar búsqueda' : 'Ver todo'}
              onAction={searchTerm ? clearSearch : onShowAll}
            />
          ) : null}
          {pageCount > 1 ? (
            <nav className="pm-menu-layout__pagination" aria-label="Paginación de productos">
              <span role="status">{start + 1}–{end} de {filteredProducts.length} productos</span>
              <div className="pm-menu-layout__page-controls">
                <button type="button" aria-label="Página anterior" disabled={currentPage === 1} onClick={() => changePage(currentPage - 1)}>
                  <i className="bi bi-chevron-left" aria-hidden="true" />
                  <span>Anterior</span>
                </button>
                <div className={`pm-menu-layout__page-numbers ${pageCount > 3 ? 'pm-menu-layout__page-numbers--many' : ''}`}>
                  {pageNumbers.map((number, index) => (
                    <span key={number}>
                      {index > 0 && number - pageNumbers[index - 1] > 1 ? <span aria-hidden="true">…</span> : null}
                      <button
                        type="button"
                        aria-label={`Página ${number}`}
                        aria-current={number === currentPage ? 'page' : undefined}
                        onClick={() => changePage(number)}
                      >
                        {number}
                      </button>
                    </span>
                  ))}
                </div>
                {pageCount > 3 ? (
                  <span className="pm-menu-layout__page-count" aria-label={`Página ${currentPage} de ${pageCount}`}>
                    {currentPage}/{pageCount}
                  </span>
                ) : null}
                <button type="button" aria-label="Página siguiente" disabled={currentPage === pageCount} onClick={() => changePage(currentPage + 1)}>
                  <span>Siguiente</span>
                  <i className="bi bi-chevron-right" aria-hidden="true" />
                </button>
              </div>
            </nav>
          ) : null}
        </div>
      </main>
      <OrderSummaryPanel
        branchName={branchName}
        orderTypeLabel={orderTypeLabel}
        items={cartItems}
        total={total}
        itemCount={itemCount}
        confirming={confirmingOrder}
        disabled={orderDisabled}
        disabledReason={orderDisabledReason}
        onIncrease={onIncreaseLine}
        onDecrease={onDecreaseLine}
        onRemove={onRemoveLine}
        onConfirm={onConfirmOrder}
      />
    </div>
  );
};

export default PremiumProductSection;
