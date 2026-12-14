import { useLayoutEffect, useRef } from 'react';

const currencyFormatter = new Intl.NumberFormat('es-HN', {
  style: 'currency',
  currency: 'HNL',
  maximumFractionDigits: 2
});

const formatExtras = (extras = []) =>
  (Array.isArray(extras) ? extras : [])
    .map((extra) => String(extra?.nombre || '').trim())
    .filter(Boolean)
    .join(', ');

const formatSauces = (sauces = []) =>
  (Array.isArray(sauces) ? sauces : [])
    .map((sauce) => {
      const qty = Number(sauce?.cantidad || 0);
      const name = String(sauce?.nombre || '').trim();
      const id = Number(sauce?.id_salsa || 0);
      if (!qty || (!name && !id)) return null;
      return `${qty}x ${name || `salsa #${id}`}`;
    })
    .filter(Boolean)
    .join(', ');

const CartDialog = ({
  branchName,
  orderTypeLabel,
  items = [],
  total = 0,
  requiresSignIn = false,
  onClose,
  onIncrease,
  onDecrease,
  onRemove,
  onConfirm,
  onCloseOrderAttempt,
  onAcknowledgeOmittedNotes,
  confirming = false,
  disabled = false,
  disabledReason = ''
}) => {
  const backdropRef = useRef(null);
  const dialogRef = useRef(null);
  const titleRef = useRef(null);
  const previousFocusRef = useRef(null);
  const backdropPressRef = useRef(false);
  const restoreFocusRef = useRef(false);

  useLayoutEffect(() => {
    const backdrop = backdropRef.current;
    const dialog = dialogRef.current;
    const ownerDocument = dialog.ownerDocument;
    previousFocusRef.current ??= ownerDocument.activeElement;
    const background = [];

    // Las notificaciones y los diálogos posteriores conservan sus capas.
    for (let sibling = backdrop.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (!sibling.inert) {
        sibling.inert = true;
        background.push(sibling);
      }
    }

    const keepFocus = (event) => {
      if (!dialog.contains(event.target)) titleRef.current?.focus({ preventScroll: true });
    };
    titleRef.current.focus({ preventScroll: true });
    ownerDocument.addEventListener('focusin', keepFocus);
    return () => {
      ownerDocument.removeEventListener('focusin', keepFocus);
      background.forEach((sibling) => { sibling.inert = false; });
      const previousFocus = previousFocusRef.current;
      if (restoreFocusRef.current && previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    if (!dialogRef.current.contains(dialogRef.current.ownerDocument.activeElement)) {
      titleRef.current.focus({ preventScroll: true });
    }
  }, [confirming, disabled, items.length, onAcknowledgeOmittedNotes, onCloseOrderAttempt]);

  const handleRequestClose = () => {
    if (confirming) return;
    restoreFocusRef.current = true;
    onClose?.();
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      handleRequestClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const dialog = event.currentTarget;
    const controls = dialog.querySelectorAll('button:not(:disabled), [tabindex="0"]');
    const first = controls[0];
    const last = controls[controls.length - 1];
    const focused = dialog.ownerDocument.activeElement;
    if (event.shiftKey && (focused === first || focused === titleRef.current)) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && focused === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  let actionLabel = requiresSignIn ? 'Iniciar sesión para continuar' : 'Confirmar pedido';
  if (confirming) actionLabel = 'Enviando pedido...';
  else if (disabled && items.length > 0) actionLabel = disabledReason || 'Sucursal cerrada';

  return (
    <div
      ref={backdropRef}
      className="pm-cart-sheet__backdrop"
      role="presentation"
      onPointerDown={(event) => {
        backdropPressRef.current = event.currentTarget === event.target;
      }}
      onClick={(event) => {
        const shouldClose = backdropPressRef.current && event.currentTarget === event.target;
        backdropPressRef.current = false;
        if (shouldClose) handleRequestClose();
      }}
    >
      <section
        ref={dialogRef}
        className="pm-cart-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pm-cart-sheet-title"
        aria-busy={confirming}
        onKeyDown={handleKeyDown}
      >
        <header className="pm-cart-sheet__header">
          <div>
            <h2 id="pm-cart-sheet-title" className="pm-cart-sheet__title" ref={titleRef} tabIndex={-1}>
              Tu pedido
            </h2>
            <p className="pm-cart-sheet__branch">
              {[branchName || 'Sucursal no definida', orderTypeLabel].filter(Boolean).join(' · ')}
            </p>
          </div>

          <button
            type="button"
            className="pm-cart-sheet__close"
            onClick={handleRequestClose}
            aria-label="Cerrar carrito"
            disabled={confirming}
          >
            <i className="bi bi-x-lg" aria-hidden="true" />
          </button>
        </header>

        <div className="pm-cart-sheet__body" role="region" aria-label="Productos de tu pedido" tabIndex={0}>
          {onAcknowledgeOmittedNotes ? (
            <div className="pm-cart-sheet__notice" role="status">
              <p>Al recargar se descartaron las notas de cocina. Puedes volver a ingresarlas configurando el producto.</p>
              <button type="button" className="pm-cart-sheet__secondary" disabled={confirming} onClick={onAcknowledgeOmittedNotes}>
                Continuar sin las notas omitidas
              </button>
            </div>
          ) : null}
          {onCloseOrderAttempt ? (
            <div className="pm-cart-sheet__notice">
              <button type="button" className="pm-cart-sheet__secondary" onClick={onCloseOrderAttempt}>
                Cerrar intento
              </button>
            </div>
          ) : null}
          {items.length === 0 ? (
            <p className="pm-cart-sheet__empty">Tu carrito está vacío.</p>
          ) : (
            <ul className="pm-cart-sheet__list">
              {items.map((item) => (
                <li key={item.line_key || item.id_detalle_menu} className="pm-cart-sheet__item">
                  <div className="pm-cart-sheet__item-heading">
                    <h3>{item.nombre}</h3>
                    <strong>{currencyFormatter.format(item.subtotal || 0)}</strong>
                  </div>
                  <div className="pm-cart-sheet__item-main">
                    {formatExtras(item.extras) ? (
                      <small className="pm-cart-sheet__line-meta">Extras: {formatExtras(item.extras)}</small>
                    ) : null}
                    {formatSauces(item.salsas_por_unidad) ? (
                      <small className="pm-cart-sheet__line-meta">
                        Salsas: {formatSauces(item.salsas_por_unidad)}
                      </small>
                    ) : null}
                    {String(item?.nota || '').trim() ? (
                      <small className="pm-cart-sheet__line-meta">
                        Nota: {String(item.nota).trim()}
                      </small>
                    ) : null}
                  </div>

                  <div className="pm-cart-sheet__item-actions">
                    <div className="pm-cart-sheet__qty" role="group" aria-label={`Cantidad de ${item.nombre}`}>
                      <button
                        type="button"
                        onClick={() => onDecrease?.(item.line_key)}
                        disabled={confirming}
                      >
                        -
                      </button>
                      <span aria-live="polite">{item.cantidad}</span>
                      <button
                        type="button"
                        onClick={() => onIncrease?.(item.line_key)}
                        disabled={confirming}
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="button"
                      className="pm-cart-sheet__secondary"
                      onClick={() => onRemove?.(item.line_key)}
                      disabled={confirming}
                    >
                      Quitar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {items.length > 0 ? (
            <p className="pm-cart-sheet__review">
              Revisa las cantidades y personalizaciones antes de continuar.
              {requiresSignIn ? ' Todavía no se enviará el pedido.' : null}
            </p>
          ) : null}
        </div>

        <footer className="pm-cart-sheet__footer">
          <div className="pm-cart-sheet__total-row">
            <span>Total</span>
            <strong aria-live="polite">{currencyFormatter.format(total || 0)}</strong>
          </div>

          <button
            type="button"
            className="pm-cart-sheet__confirm"
            disabled={items.length === 0 || confirming || disabled}
            onClick={onConfirm}
          >
            {actionLabel}
          </button>
        </footer>
      </section>
    </div>
  );
};

const CartSheet = ({ open, ...props }) => open ? <CartDialog {...props} /> : null;

export default CartSheet;
