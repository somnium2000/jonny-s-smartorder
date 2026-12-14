import { PUBLIC_MENU_ORDER_TYPE_OPTIONS, PUBLIC_MENU_ORDER_TYPES } from '../../types/publicMenuTypes';

const ORDER_TYPE_ICONS = {
  [PUBLIC_MENU_ORDER_TYPES.DINE_IN]: 'bi-shop',
  [PUBLIC_MENU_ORDER_TYPES.PICKUP]: 'bi-bag-check',
  [PUBLIC_MENU_ORDER_TYPES.DELIVERY]: 'bi-truck'
};

const ORDER_TYPE_LABELS = {
  [PUBLIC_MENU_ORDER_TYPES.DINE_IN]: 'En local',
  [PUBLIC_MENU_ORDER_TYPES.PICKUP]: 'Retiro',
  [PUBLIC_MENU_ORDER_TYPES.DELIVERY]: 'Delivery'
};

const HeaderPanel = ({
  panel,
  icon,
  label,
  accessibleLabel,
  title,
  openPanel,
  onTogglePanel,
  onClick,
  children
}) => {
  const open = openPanel === panel;
  const panelId = 'pm-landing-panel-' + panel;

  return (
    <div className={'pm-landing-nav__disclosure pm-landing-nav__disclosure--' + panel}>
      <button
        type="button"
        className="pm-landing-nav__button"
        aria-label={accessibleLabel}
        aria-expanded={onClick ? undefined : open}
        aria-controls={open ? panelId : undefined}
        onClick={onClick || ((event) => onTogglePanel(panel, event))}
      >
        <i className={'bi ' + icon} aria-hidden="true" />
        <span>{label}</span>
        {panel !== 'account' && <i className="bi bi-chevron-down" aria-hidden="true" />}
      </button>

      {open ? (
        <div className="pm-landing-nav__panel" id={panelId} role="group" aria-label={title}>
          <strong className="pm-landing-nav__panel-title">{title}</strong>
          {children}
        </div>
      ) : null}
    </div>
  );
};

const PremiumHeaderActions = ({
  branchName = 'Sucursal',
  branchId = null,
  orderTypeLabel = 'Pedido',
  orderType = '',
  onChangeBranch,
  onSelectBranch,
  branches = [],
  branchesLoading = false,
  branchesError = '',
  onReloadBranches,
  onChangeOrderType,
  cartCount = 0,
  onHomeClick,
  onUserClick,
  onLogout,
  onCartClick,
  greetingName = '',
  theme = 'dark',
  onToggleTheme,
  menuButton,
  openPanel,
  onTogglePanel,
  onClosePanel
}) => {
  const hasBranchList = Array.isArray(branches) && branches.length > 0;
  const nextTheme = theme === 'light' ? 'Oscuro' : 'Claro';

  const runAction = (action, restoreFocus = false) => {
    onClosePanel(restoreFocus);
    action?.();
  };

  return (
    <div className="pm-landing-nav__bar">
      <nav className="pm-landing-nav__primary" aria-label="Navegación del menú público">
        {menuButton}
        <HeaderPanel
          panel="account"
          icon="bi-person-circle"
          label="Mi cuenta"
          accessibleLabel={greetingName ? 'Mi cuenta: Usuario ' + greetingName : 'Mi cuenta: Iniciar sesion'}
          title="Mi cuenta"
          openPanel={openPanel}
          onTogglePanel={onTogglePanel}
          onClick={greetingName ? undefined : () => runAction(onUserClick)}
        >
          <button
            type="button"
            className="pm-landing-nav__option"
            onClick={() => runAction(onLogout)}
          >
            <i className="bi bi-box-arrow-right" aria-hidden="true" />
            <span>Cerrar sesión</span>
          </button>
        </HeaderPanel>

        <button
          type="button"
          className="pm-landing-nav__button"
          onClick={(event) => runAction(() => onCartClick?.(event))}
          aria-describedby={cartCount > 0 ? 'pm-landing-cart-count' : undefined}
          aria-label="Carrito"
        >
          <i className="bi bi-cart3" aria-hidden="true" />
          <span>Carrito</span>
          {cartCount > 0 && (
            <span className="pm-landing-nav__cart-count" id="pm-landing-cart-count">
              <span className="visually-hidden">Artículos en el carrito: </span>{cartCount}
            </span>
          )}
        </button>

        <button type="button" className="pm-landing-nav__button" onClick={() => runAction(onHomeClick)}>
          <i className="bi bi-house-door" aria-hidden="true" />
          <span>Inicio</span>
        </button>
      </nav>

      <div className="pm-landing-nav__context" role="group" aria-label="Contexto del pedido">
        <HeaderPanel
          panel="branch"
          icon="bi-geo-alt"
          label={branchName}
          accessibleLabel={'Sucursal: ' + branchName}
          title="Sucursales disponibles"
          openPanel={openPanel}
          onTogglePanel={onTogglePanel}
        >
          {branchesLoading && <p role="status">Cargando sucursales…</p>}

          {!branchesLoading && branchesError && (
            <button type="button" className="pm-landing-nav__option" onClick={onReloadBranches}>
              <i className="bi bi-arrow-clockwise" aria-hidden="true" />
              <span>Reintentar carga</span>
            </button>
          )}

          {!branchesLoading && !branchesError && hasBranchList && branches.map((branch) => (
            <button
              type="button"
              key={branch.id}
              className="pm-landing-nav__option"
              aria-pressed={Number(branch.id) === Number(branchId)}
              onClick={() => runAction(() => onSelectBranch?.(branch), true)}
            >
              <i className="bi bi-shop" aria-hidden="true" />
              <span>{branch.displayName || branch.name || 'Sucursal'}</span>
            </button>
          ))}

          {!branchesLoading && !branchesError && !hasBranchList && (
            <button
              type="button"
              className="pm-landing-nav__option"
              onClick={() => runAction(onChangeBranch, true)}
            >
              <i className="bi bi-geo-alt" aria-hidden="true" />
              <span>Buscar sucursal</span>
            </button>
          )}
        </HeaderPanel>

        <HeaderPanel
          panel="order"
          icon={ORDER_TYPE_ICONS[orderType] || 'bi-receipt'}
          label={ORDER_TYPE_LABELS[orderType] || 'Modalidad'}
          accessibleLabel={'Tipo de pedido: ' + orderTypeLabel}
          title="Tipos de pedido"
          openPanel={openPanel}
          onTogglePanel={onTogglePanel}
        >
          {PUBLIC_MENU_ORDER_TYPE_OPTIONS.map((option) => (
            <button
              type="button"
              key={option.id}
              className="pm-landing-nav__option"
              aria-pressed={option.id === orderType}
              onClick={() => runAction(() => onChangeOrderType?.(option.id), true)}
            >
              <i className={'bi ' + ORDER_TYPE_ICONS[option.id]} aria-hidden="true" />
              <span>{option.title}</span>
            </button>
          ))}
        </HeaderPanel>

        <button
          type="button"
          className="pm-landing-nav__button pm-landing-nav__theme"
          onClick={() => runAction(onToggleTheme)}
          aria-label={'Cambiar a modo ' + nextTheme.toLowerCase()}
        >
          <i className={theme === 'light' ? 'bi bi-moon-stars' : 'bi bi-sun'} aria-hidden="true" />
          <span>{nextTheme}</span>
        </button>
      </div>
    </div>
  );
};

export default PremiumHeaderActions;
