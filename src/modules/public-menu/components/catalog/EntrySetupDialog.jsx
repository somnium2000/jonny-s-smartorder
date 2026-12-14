import { useLayoutEffect, useRef } from 'react';
import { PUBLIC_MENU_ORDER_TYPE_OPTIONS, PUBLIC_MENU_ORDER_TYPES } from '../../types/publicMenuTypes';
import '../../styles/components/entry-setup-dialog.css';

const ORDER_TYPE_ICONS = {
  [PUBLIC_MENU_ORDER_TYPES.DINE_IN]: 'bi-shop',
  [PUBLIC_MENU_ORDER_TYPES.PICKUP]: 'bi-bag-check',
  [PUBLIC_MENU_ORDER_TYPES.DELIVERY]: 'bi-truck'
};

const EntrySetupOption = ({ icon, title, description, selected, onSelect }) => (
  <button
    type="button"
    className="pm-entry-setup-modal__option"
    aria-pressed={selected}
    onClick={onSelect}
  >
    <span className="pm-entry-setup-modal__option-icon" aria-hidden="true">
      <i className={'bi ' + icon} />
    </span>
    <span className="pm-entry-setup-modal__option-copy">
      <strong>{title}</strong>
      <small>{description}</small>
    </span>
    <span className="pm-entry-setup-modal__option-indicator" aria-hidden="true">
      {selected && <i className="bi bi-check-lg" />}
    </span>
  </button>
);

const EntrySetupDialog = ({
  branches,
  branchesLoading,
  branchesError,
  branchId,
  orderType,
  onBranchChange,
  onOrderTypeChange,
  onRetry,
  onContinue,
  onViewMenu
}) => {
  const dialogRef = useRef(null);
  const titleRef = useRef(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    titleRef.current.focus({ preventScroll: true });

    return () => {
      dialog.close();
    };
  }, []);

  const handleKeyDown = (event) => {
    if (event.key !== 'Tab') return;

    const dialog = event.currentTarget;
    const controls = [...dialog.querySelectorAll('button:not(:disabled)')];
    const first = controls[0];
    const last = controls.at(-1);
    const focused = dialog.ownerDocument.activeElement;

    if (event.shiftKey && (focused === first || focused === titleRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && focused === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const handleCancel = (event) => {
    event.preventDefault();
    onViewMenu();
  };

  return (
    <dialog
      ref={dialogRef}
      className="pm-entry-setup-modal"
      aria-labelledby="pm-entry-setup-title"
      aria-describedby="pm-entry-setup-description"
      onKeyDown={handleKeyDown}
      onCancel={handleCancel}
    >
      <header className="pm-entry-setup-modal__header">
        <span className="pm-entry-setup-modal__heading-icon" aria-hidden="true">
          <i className="bi bi-compass" />
        </span>
        <div>
          <h2 id="pm-entry-setup-title" ref={titleRef} tabIndex={-1}>
            Seleccione la sucursal y modalidad
          </h2>
          <p id="pm-entry-setup-description">
            Puede cambiar su elección desde la barra superior.
          </p>
        </div>
      </header>

      <div className="pm-entry-setup-modal__content">
        <section className="pm-entry-setup-modal__section" aria-labelledby="pm-entry-setup-branch">
          <h3 id="pm-entry-setup-branch">Sucursal</h3>
          <div className="pm-entry-setup-modal__options" role="group" aria-label="Sucursales disponibles">
            {branchesLoading ? <p role="status">Cargando sucursales…</p> : null}

            {!branchesLoading && branchesError ? (
              <button type="button" className="btn pm-entry-setup-modal__secondary" onClick={onRetry}>
                <i className="bi bi-arrow-clockwise" aria-hidden="true" /> Reintentar carga
              </button>
            ) : null}

            {!branchesLoading && !branchesError && branches.map((branch) => {
              const id = String(Number(branch?.id || 0));
              return (
                <EntrySetupOption
                  key={id}
                  icon="bi-shop"
                  title={branch.displayName || branch.name || 'Sucursal'}
                  description={branch.statusLabel || (branch.isOpen ? 'Abierto ahora' : 'Cerrado')}
                  selected={Number(branchId || 0) === Number(id)}
                  onSelect={() => onBranchChange(id)}
                />
              );
            })}

            {!branchesLoading && !branchesError && branches.length === 0 ? (
              <p role="status">No hay sucursales disponibles.</p>
            ) : null}
          </div>
        </section>

        <section className="pm-entry-setup-modal__section" aria-labelledby="pm-entry-setup-order-type">
          <h3 id="pm-entry-setup-order-type">Tipo de pedido</h3>
          <div className="pm-entry-setup-modal__options" role="group" aria-label="Tipos de pedido">
            {PUBLIC_MENU_ORDER_TYPE_OPTIONS.map((option) => (
              <EntrySetupOption
                key={option.id}
                icon={ORDER_TYPE_ICONS[option.id]}
                title={option.title}
                description={option.description}
                selected={option.id === orderType}
                onSelect={() => onOrderTypeChange(option.id)}
              />
            ))}
          </div>
        </section>
      </div>

      <footer className="pm-entry-setup-modal__actions">
        <button type="button" className="btn pm-entry-setup-modal__secondary" onClick={onViewMenu}>
          Ver menú
        </button>
        <button
          type="button"
          className="btn pm-entry-setup-modal__primary"
          onClick={onContinue}
          disabled={!branchId || !orderType}
        >
          Continuar <i className="bi bi-arrow-right" aria-hidden="true" />
        </button>
      </footer>
    </dialog>
  );
};

export default EntrySetupDialog;
