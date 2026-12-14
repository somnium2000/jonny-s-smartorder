import { formatPublicMenuCategoryLabel } from '../../utils/publicMenuCategoryLabels';

const PremiumNavCategories = ({ categories = [], selectedCategory = 'all', onSelectCategory }) => (
  <nav className="pm-landing-nav__category-list" aria-label="Categorias del menu">
    {categories.map((category) => (
      <button
        key={category}
        type="button"
        className="pm-landing-nav__option pm-landing-nav__category-card"
        aria-pressed={selectedCategory === category}
        onClick={() => onSelectCategory?.(category)}
      >
        <span>{formatPublicMenuCategoryLabel(category)}</span>
        <i className="bi bi-chevron-right" aria-hidden="true" />
      </button>
    ))}
  </nav>
);

export default PremiumNavCategories;
