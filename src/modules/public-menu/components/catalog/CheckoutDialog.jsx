import { useLayoutEffect, useRef } from 'react';
import { PUBLIC_MENU_ORDER_TYPES } from '../../types/publicMenuTypes';
import '../../styles/components/checkout-dialog.css';

const modes = [
  [PUBLIC_MENU_ORDER_TYPES.DINE_IN, 'Local'],
  [PUBLIC_MENU_ORDER_TYPES.PICKUP, 'Retiro'],
  [PUBLIC_MENU_ORDER_TYPES.DELIVERY, 'Delivery']
];

const money = new Intl.NumberFormat('es-HN', { style: 'currency', currency: 'HNL' });

const CheckoutField = ({ field, label, value, onChange, error, ...inputProps }) => {
  const id = `pm-checkout-${field}`;
  const errorId = `${id}-error`;

  return (
    <div className="pm-checkout__field">
      <label htmlFor={id}>{label}</label>
      <input
        {...inputProps}
        id={id}
        required
        value={value}
        onChange={(event) => onChange(field, event.target.value)}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
      />
      {error ? <p className="pm-checkout__error" id={errorId}>{error}</p> : null}
    </div>
  );
};

const CheckoutDialog = ({
  branchName, orderType, orderTypeLabel, pickupPaymentMethod, knownContact, phoneDisplay,
  draft, errors, transferInfoMessage, total, notice, disabledReason, onModeChange, onChange, onBack, onContinue
}) => {
  const dialogRef = useRef(null);
  const titleRef = useRef(null);
  const focusErrorRef = useRef(false);
  const isDelivery = orderType === PUBLIC_MENU_ORDER_TYPES.DELIVERY;
  const isPickup = orderType === PUBLIC_MENU_ORDER_TYPES.PICKUP;
  const payment = pickupPaymentMethod === 'transferencia' ? 'Transferencia'
    : pickupPaymentMethod === 'caja' ? 'En caja' : '';

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    titleRef.current.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);

  useLayoutEffect(() => {
    if (!focusErrorRef.current) return;
    focusErrorRef.current = false;
    dialogRef.current.querySelector('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const handleKeyDown = (event) => {
    if (event.key !== 'Tab') return;
    const dialog = event.currentTarget;
    const controls = dialog.querySelectorAll('button:not(:disabled), input, [tabindex="0"]');
    const first = controls[0];
    const last = controls[controls.length - 1];
    const focused = dialog.ownerDocument.activeElement;
    if (event.shiftKey && (focused === first || focused === titleRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && focused === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const field = (key, label, inputProps = {}) => (
    <CheckoutField
      field={key}
      label={label}
      value={key === 'contactPhone' ? phoneDisplay : draft[key]}
      onChange={onChange}
      error={errors[key]}
      type="text"
      {...inputProps}
    />
  );

  return (
    <dialog
      ref={dialogRef}
      className="pm-checkout"
      aria-labelledby="pm-checkout-title"
      onKeyDown={handleKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        onBack();
      }}
    >
      <form
        className="pm-checkout__form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (disabledReason) return;
          focusErrorRef.current = true;
          onContinue();
        }}
      >
        <header className="pm-checkout__header">
          <div>
            <p className="pm-checkout__step">Datos del pedido</p>
            <h2 id="pm-checkout-title" ref={titleRef} tabIndex={-1}>Completa tu pedido</h2>
            <p className="pm-checkout__context">{branchName} · {orderTypeLabel}</p>
          </div>
          <button type="button" className="pm-checkout__close" aria-label="Cerrar checkout" onClick={onBack}>
            <i className="bi bi-x-lg" aria-hidden="true" />
          </button>
        </header>

        <div className="pm-checkout__body" role="region" aria-label="Datos y total del pedido" tabIndex={0}>
          <div className="pm-checkout__modes" role="group" aria-label="Modalidad del pedido">
            {modes.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={value === orderType} onClick={() => onModeChange(value)}>
                {label}
              </button>
            ))}
          </div>
          {notice ? <p className="pm-checkout__notice" role="status">{notice}</p> : null}
          {!knownContact.name && field('contactName', 'Nombre completo', {
            autoComplete: 'name', placeholder: 'Ej. Juan Pérez'
          })}
          {!knownContact.phone && field('contactPhone', 'Teléfono de contacto', {
            type: 'tel', autoComplete: 'tel-national', inputMode: 'numeric', pattern: '[0-9-]*',
            maxLength: 9, placeholder: 'Ej. 8916-1389'
          })}
          {!knownContact.email && field('contactEmail', 'Correo electrónico', {
            type: 'email', autoComplete: 'email', placeholder: 'Ej. cliente@correo.com'
          })}
          {isDelivery ? (
            <>
              {field('deliveryAddress', 'Dirección de entrega', {
                autoComplete: 'street-address', placeholder: 'Colonia, calle, casa o punto de entrega'
              })}
              {field('deliveryReference', 'Referencia de entrega', { placeholder: 'Ej. portón negro, frente al parque' })}
              {field('transferProof', 'Referencia o comprobante de transferencia', {
                autoComplete: 'off', placeholder: 'Ej. referencia de transferencia'
              })}
              <p className="pm-checkout__hint">{transferInfoMessage}</p>
            </>
          ) : null}
          {isPickup && payment ? <p className="pm-checkout__hint">Método de pago · {payment}</p> : null}
          {disabledReason ? <p className="pm-checkout__hint" role="status">{disabledReason}</p> : null}
          <div className="pm-checkout__total">
            <span>Total del pedido</span>
            <strong aria-live="polite">{money.format(total)}</strong>
          </div>
        </div>

        <footer className="pm-checkout__actions">
          <button type="button" onClick={onBack}>Volver al carrito</button>
          <button type="submit" disabled={Boolean(disabledReason)}>Revisar y continuar</button>
        </footer>
      </form>
    </dialog>
  );
};

export default CheckoutDialog;
