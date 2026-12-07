export default function VentaPaymentMethods({ options, value, onChange, className }) {
  return <div className={className} role="group" aria-label="Método de pago">
    {options.map((option) => <button type="button" key={option.value}
      aria-pressed={String(value) === String(option.value)}
      onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}
