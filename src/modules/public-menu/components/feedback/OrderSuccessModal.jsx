import { useLayoutEffect, useRef } from 'react';

const currencyFormatter = new Intl.NumberFormat('es-HN', {
  style: 'currency',
  currency: 'HNL',
  maximumFractionDigits: 2
});

const formatTicket = (order) =>
  String(order?.numero_ticket || order?.id_pedido || '').trim();

const formatTotal = (value) => currencyFormatter.format(Number(value || 0));

// Modal final para que el cliente tenga certeza de que su pedido fue recibido.
const OrderSuccessModal = ({
  open,
  order,
  branchName = '',
  orderTypeLabel = '',
  recovered = false,
  onClose
}) => {
  const dialogRef = useRef(null);

  useLayoutEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  if (!open) return null;

  const ticket = formatTicket(order);

  return (
    <dialog
      ref={dialogRef}
      className="pm-order-success__backdrop"
      aria-labelledby="pm-order-success-title"
      aria-describedby="pm-order-success-message"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <section className="pm-order-success">
        <button
          type="button"
          className="pm-order-success__close"
          onClick={onClose}
          aria-label="Cerrar confirmación"
        >
          <i className="bi bi-x-lg" aria-hidden="true" />
        </button>

        <div className="pm-order-success__icon" aria-hidden="true">
          <i className="bi bi-check2" />
        </div>

        <header className="pm-order-success__heading">
          <span className="pm-order-success__eyebrow">Pedido recibido</span>
          <h2 id="pm-order-success-title">{recovered ? 'Encontramos tu pedido' : 'Tu orden fue enviada correctamente'}</h2>
          <p id="pm-order-success-message">Puedes guardar este número para consultar el estado con el restaurante.</p>
        </header>

        <dl className="pm-order-success__summary">
          {ticket ? (
            <div>
              <dt>Pedido</dt>
              <dd>{ticket}</dd>
            </div>
          ) : null}
          <div>
            <dt>Sucursal</dt>
            <dd>{branchName || 'Jonny\'s'}</dd>
          </div>
          <div>
            <dt>Tipo</dt>
            <dd>{orderTypeLabel || 'Pedido'}</dd>
          </div>
          <div>
            <dt>Total</dt>
            <dd>{formatTotal(order?.total)}</dd>
          </div>
          {recovered && order?.estado ? (
            <div>
              <dt>Estado</dt>
              <dd>{order.estado.replaceAll('_', ' ')}</dd>
            </div>
          ) : null}
          {recovered && order?.estado_pago ? (
            <div>
              <dt>Pago</dt>
              <dd>{order.estado_pago.replaceAll('_', ' ')}</dd>
            </div>
          ) : null}
        </dl>

        <div className="pm-order-success__actions">
          <button type="button" className="pm-order-success__primary" onClick={onClose}>
            Seguir viendo menu
          </button>
        </div>
      </section>
    </dialog>
  );
};

export default OrderSuccessModal;
