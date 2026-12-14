import { formatPublicMenuCategoryLabel } from '../../utils/publicMenuCategoryLabels';

const PremiumNavCategories = ({ categories = [], selectedCategory = 'all', onSelectCategory }) => (
  <nav className="pm-landing-nav__category-list" aria-label="Categorias del menu">
    {categories.map((category) => (
      <button
        key={category}
        type="button"
        className="pm-landing-nav__option"
        aria-pressed={selectedCategory === category}
        onClick={() => onSelectCategory?.(category)}
      >
        {formatPublicMenuCategoryLabel(category)}
      </button>
    ))}
  </nav>
);

export default PremiumNavCategories;
