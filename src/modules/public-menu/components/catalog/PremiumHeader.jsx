import { useEffect, useRef, useState } from 'react';
import PremiumNavCategories from './PremiumNavCategories';
import PremiumHeaderActions from './PremiumHeaderActions';
import '../../styles/components/landing-navigation.css';

const PremiumHeader = ({ categories = [], selectedCategory = 'all', onSelectCategory, ...actions }) => {
  const [openPanel, setOpenPanel] = useState(null);
  const headerRef = useRef(null);
  const triggerRef = useRef(null);
  const closeCategoriesRef = useRef(null);

  useEffect(() => {
    if (!openPanel) return undefined;

    const closeOnOutsidePointer = (event) => {
      if (!headerRef.current?.contains(event.target)) setOpenPanel(null);
    };

    const closeOnEscape = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setOpenPanel(null);
      triggerRef.current?.focus({ preventScroll: true });
    };

    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [openPanel]);

  useEffect(() => {
    if (openPanel === 'categories') closeCategoriesRef.current?.focus({ preventScroll: true });
  }, [openPanel]);

  const togglePanel = (panel, event) => {
    triggerRef.current = event.currentTarget;
    setOpenPanel((current) => current === panel ? null : panel);
  };

  const closePanel = (restoreFocus = false) => {
    setOpenPanel(null);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };

  const categoriesOpen = openPanel === 'categories';

  return (
    <header
      ref={headerRef}
      className="pm-landing-nav"
      aria-label="Cabecera principal del catálogo"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) closePanel();
      }}
    >
      <PremiumHeaderActions
        {...actions}
        openPanel={openPanel}
        onTogglePanel={togglePanel}
        onClosePanel={closePanel}
        menuButton={(
          <button
            type="button"
            className="pm-landing-nav__button"
            aria-expanded={categoriesOpen}
            aria-controls={categoriesOpen ? 'pm-landing-categories' : undefined}
            onClick={(event) => togglePanel('categories', event)}
          >
            <i className="bi bi-list" aria-hidden="true" />
            <span>Menú</span>
          </button>
        )}
      />

      {categoriesOpen ? (
        <div className="pm-landing-nav__categories" id="pm-landing-categories">
          <div className="pm-landing-nav__categories-header">
            <div>
              <h2>Elige una categoría</h2>
              <p>¿Qué deseas pedir?</p>
            </div>
            <button
              ref={closeCategoriesRef}
              type="button"
              className="pm-landing-nav__close"
              aria-label="Cerrar menú"
              onClick={() => closePanel(true)}
            >
              <i className="bi bi-x-lg" aria-hidden="true" />
              <span aria-hidden="true">Cerrar</span>
            </button>
          </div>
          <PremiumNavCategories
            categories={categories}
            selectedCategory={selectedCategory}
            onSelectCategory={(category) => {
              closePanel(true);
              onSelectCategory?.(category);
            }}
          />
        </div>
      ) : null}
    </header>
  );
};

export default PremiumHeader;
