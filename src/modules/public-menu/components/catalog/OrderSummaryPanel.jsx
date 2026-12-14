const currencyFormatter = new Intl.NumberFormat('es-HN', {
  style: 'currency',
  currency: 'HNL',
  maximumFractionDigits: 2
});

const formatLineNote = (value) => String(value || '').trim();

const OrderSummaryPanel = ({
  branchName = '',
  orderTypeLabel = '',
  items = [],
  total = 0,
  itemCount = 0,
  onIncrease,
  onDecrease,
  onRemove,
  onConfirm,
  confirming = false,
  disabled = false,
  disabledReason = ''
}) => (
  <aside className="pm-order-summary-panel" aria-label="Detalle de orden">
    <header className="pm-order-summary-panel__header">
      <div>
        <h2><i className="bi bi-cart3" aria-hidden="true" /> Tu pedido</h2>
        <p>{[branchName || 'Sucursal', orderTypeLabel].filter(Boolean).join(' · ')}</p>
      </div>
      <span className="pm-order-summary-panel__count">
        {itemCount} {itemCount === 1 ? 'unidad' : 'unidades'}
      </span>
    </header>

    <div className="pm-order-summary-panel__body" role="region" aria-label="Productos de tu pedido" tabIndex={0}>
      {items.length === 0 ? (
        <div className="pm-order-summary-panel__empty">
          <i className="bi bi-cart3" aria-hidden="true" />
          <strong>Tu pedido está vacío</strong>
          <p>Selecciona un producto del catálogo para comenzar.</p>
        </div>
      ) : (
        <ul className="pm-order-summary-panel__list">
          {items.map((item) => (
            <li key={item.line_key || item.id_detalle_menu} className="pm-order-summary-panel__item">
              <div className="pm-order-summary-panel__item-main">
                <strong>{item.nombre}</strong>
                <span className="pm-order-summary-panel__line-total">{currencyFormatter.format(item.subtotal || 0)}</span>
                <small>{currencyFormatter.format(item.precio_unitario || 0)} / unidad</small>
                {formatLineNote(item?.nota) ? (
                  <span className="pm-order-summary-panel__line-note">
                    Nota: {formatLineNote(item.nota)}
                  </span>
                ) : null}
              </div>
              <div className="pm-order-summary-panel__item-actions">
                <div className="pm-order-summary-panel__qty">
                  <button type="button" onClick={() => onDecrease?.(item.line_key)} aria-label="Quitar unidad">
                    -
                  </button>
                  <span>{item.cantidad}</span>
                  <button type="button" onClick={() => onIncrease?.(item.line_key)} aria-label="Agregar unidad">
                    +
                  </button>
                </div>
                <button type="button" className="pm-order-summary-panel__remove" onClick={() => onRemove?.(item.line_key)}>
                  <i className="bi bi-trash" aria-hidden="true" />
                  Quitar
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>

    <footer className="pm-order-summary-panel__footer">
      <div className="pm-order-summary-panel__total">
        <span>Total</span>
        <strong>{currencyFormatter.format(total || 0)}</strong>
      </div>
      <button
        type="button"
        className="pm-order-summary-panel__confirm"
        disabled={items.length === 0 || confirming || disabled}
        onClick={onConfirm}
      >
        {confirming ? 'Enviando...' : (disabled && items.length > 0 ? disabledReason || 'Sucursal cerrada' : 'Continuar')}
        {!confirming && !disabled ? <i className="bi bi-chevron-right" aria-hidden="true" /> : null}
      </button>
      {items.length > 0 ? <p>Revisa tu pedido antes de continuar.</p> : null}
    </footer>
  </aside>
);

export default OrderSummaryPanel;
