import AppSelect from '../../../../components/common/AppSelect';
import { accountOrderCode, accountTitle } from '../utils/cuentasAbiertasDisplay';

export default function CuentaConsumoCheckout({ composer, accountDraft, reference, onReferenceChange, busy, error, pending, onSubmit, onRecover, onClose, onExitAccount }) {
  const opening = accountDraft.operation === 'ABRIR';
  const account = accountDraft.account;
  return <section className="cuenta-consumo-checkout" aria-labelledby="cuenta-consumo-title">
    <header><div>
      <small>{opening ? 'Nueva cuenta' : accountOrderCode(account)}</small>
      <h2 id="cuenta-consumo-title">{opening ? 'Abrir cuenta' : `Agregar consumo a ${accountTitle(account)}`}</h2>
      <p>Este carrito contiene solo los artículos nuevos. Se creará un pedido independiente.</p>
    </div><button type="button" onClick={onExitAccount}>Volver a Pedidos</button></header>
    {opening ? <div className="cuenta-consumo-checkout__fields">
      <label>Referencia de cuenta (opcional)
        <input value={reference} maxLength={120} placeholder="Ej. Mesa 4" onChange={(event) => onReferenceChange(event.target.value)} />
      </label>
      <AppSelect label="Cliente" value={composer.selectedClient}
        options={composer.clientes.map((client) => ({ value: String(client.value), label: client.label }))}
        onChange={composer.setSelectedClient} className="app-select--compact app-select--warm" />
    </div> : <p>Cliente: {account.nombre_cliente || 'Consumidor final'} · Saldo actual: {composer.formatCurrency(account.monto_pendiente)}</p>}
    <div className="cuenta-consumo-checkout__summary">
      <span>Nuevo consumo · {composer.cartCount} {composer.cartCount === 1 ? 'artículo' : 'artículos'}</span>
      <strong>{composer.formatCurrency(composer.total)}</strong>
    </div>
    <p>El importe definitivo se calculará en el servidor. La cuenta seguirá abierta.</p>
    {error ? <p role="alert" className="cuenta-consumo-checkout__error">{error}</p> : null}
    {pending ? <div className="cuenta-consumo-checkout__pending" role="status">
      <p>Resultado incierto. Conservamos la clave y el pedido original para recuperarlo sin duplicar consumos.</p>
      <button type="button" onClick={onRecover} disabled={busy}>Recuperar resultado</button>
    </div> : null}
    <footer>
      <button type="button" onClick={onClose} disabled={busy}>Volver al catálogo</button>
      <button type="button" className="btn btn-primary" disabled={busy || !!pending || !composer.canContinue}
        onClick={() => onSubmit(reference.trim())}>{busy ? 'Guardando…' : opening ? 'Abrir cuenta y enviar pedido' : 'Agregar solo este consumo'}</button>
    </footer>
  </section>;
}
