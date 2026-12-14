const CategoryHeader = ({
  title = 'Menu',
  count = 0,
  availableCount = 0
}) => (
  <header className="pm-menu-category-header">
    <div>
      <span className="pm-menu-category-header__eyebrow">Menú de JONNY’S</span>
      <h2 className="pm-menu-category-header__title">{title}</h2>
      <p className="pm-menu-category-header__subtitle">Elige lo que deseas agregar a tu pedido.</p>
    </div>
    <div className="pm-menu-category-header__meta" aria-label="Resumen de productos">
      {count} {count === 1 ? 'producto' : 'productos'} · {availableCount} disponibles
    </div>
  </header>
);

export default CategoryHeader;
