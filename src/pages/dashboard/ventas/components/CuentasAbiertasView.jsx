import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import cuentasAbiertasService from '../../../../services/cuentasAbiertasService';
import { formatCurrency } from '../utils/ventasHelpers';
import { parseCajaDateTimeValue } from '../utils/cajasHelpers';
import VentaPaymentMethods from './VentaPaymentMethods';
import '../styles/cuentasAbiertas.css';

const dateLabel = (value) => value ? new Intl.DateTimeFormat('es-HN', {
  timeZone: 'America/Tegucigalpa', dateStyle: 'short', timeStyle: 'short'
}).format(new Date(parseCajaDateTimeValue(value))) : 'Sin hora';
const accountLabel = (account) => account?.numero_pedido_inicial || 'Cuenta sin pedido';
const normalizedState = (value) => String(value || '').trim().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '_').toUpperCase();
const stateLabel = (value) => ({ ABIERTA: 'Abierta', CERRADA: 'Cerrada', PENDIENTE: 'Pendiente',
  EN_COCINA: 'En cocina', EN_PREPARACION: 'En preparación', LISTO_PARA_ENTREGA: 'Listo para entregar',
  COMPLETADO: 'Entregado', ENTREGADO: 'Entregado', NO_ENTREGADO: 'No entregado', CANCELADO: 'Cancelado' }[normalizedState(value)] || '');
const stateTone = (value) => ['CERRADA', 'COMPLETADO', 'ENTREGADO'].includes(normalizedState(value)) ? 'success'
  : ['EN_COCINA', 'EN_PREPARACION', 'LISTO_PARA_ENTREGA'].includes(normalizedState(value)) ? 'preparing'
    : ['CANCELADO', 'NO_ENTREGADO'].includes(normalizedState(value)) ? 'danger' : 'pending';
const messageFor = (error) => error?.code === 'RETRY_SAME_KEY'
  ? 'Resultado incierto. Recupera esta operación con la misma clave antes de continuar.'
  : error?.message || 'No se pudo completar la operación.';
const cents = (value) => /^\d+(?:\.\d{1,2})?$/.test(String(value ?? '').trim())
  ? Math.round(Number(value) * 100) : null;
const newSplitPayment = () => ({ monto: '', methodId: '', cashReceived: '', reference: '' });

export default function CuentasAbiertasView({ idSucursal, idUsuario, sessionId, sessionLoading, sessionError,
  initialAccountId, scopeControl, onStartAccount, onOrderConfirmed, onChargeConfirmed, onPrepareChargePrint, onSummaryChange }) {
  const [estado, setEstado] = useState('ABIERTA');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [page, setPage] = useState(1);
  const [listing, setListing] = useState({ items: [], total: 0, page_size: 20 });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState(() => Number(initialAccountId) || null);
  const [detail, setDetail] = useState(null);
  const [precuenta, setPrecuenta] = useState(null);
  const [methods, setMethods] = useState([]);
  const [methodId, setMethodId] = useState('');
  const [cashReceived, setCashReceived] = useState('');
  const [reference, setReference] = useState('');
  const [checkout, setCheckout] = useState(false);
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitPayments, setSplitPayments] = useState(() => [newSplitPayment(), newSplitPayment()]);
  const [pending, setPending] = useState(() => cuentasAbiertasService.pending());
  const [mobileDetail, setMobileDetail] = useState(() => window.matchMedia('(max-width: 767.98px)').matches);
  const detailRef = useRef(null);
  const detailOpenerRef = useRef(null);
  const detailRequestRef = useRef(0);
  const detailId = detail?.id_cuenta_abierta;

  useEffect(() => {
    const media = window.matchMedia('(max-width: 767.98px)');
    const update = () => setMobileDetail(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  const closeDetail = useCallback(() => {
    setDetail(null);
    setPrecuenta(null);
    window.requestAnimationFrame(() => detailOpenerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!detailId) return undefined;
    const dialog = detailRef.current;
    if (mobileDetail) dialog?.querySelector('button')?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); closeDetail(); return; }
      if (!mobileDetail || event.key !== 'Tab' || !dialog) return;
      const focusable = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')];
      if (!focusable.length) { event.preventDefault(); dialog.focus(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [detailId, closeDetail, mobileDetail]);

  const load = useCallback(async () => {
    if (!idSucursal) { setListing({ items: [], total: 0, page_size: 20 }); return; }
    setLoading(true);
    try {
      const response = await cuentasAbiertasService.list({
        id_sucursal: idSucursal, estado, q: deferredSearch, page, page_size: 20
      });
      setListing(response);
      onSummaryChange?.(response.summary);
      setError('');
    } catch (cause) { setError(messageFor(cause)); }
    finally { setLoading(false); }
  }, [deferredSearch, estado, idSucursal, page, onSummaryChange]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { detailRequestRef.current += 1; setPage(1); setSelectedId(Number(initialAccountId) || null); setDetail(null); setPrecuenta(null); }, [idSucursal, idUsuario, initialAccountId]);
  useEffect(() => { setPage(1); }, [deferredSearch, estado]);
  useEffect(() => {
    if (!idSucursal) return;
    let active = true;
    cuentasAbiertasService.paymentMethods(idSucursal).then((response) => {
      if (active) setMethods(Array.isArray(response?.items) ? response.items : []);
    }).catch((cause) => { if (active) setError(messageFor(cause)); });
    return () => { active = false; };
  }, [idSucursal]);

  const openDetail = async (id, opener) => {
    const requestId = ++detailRequestRef.current;
    detailOpenerRef.current = opener;
    setSelectedId(id);
    setPrecuenta(null);
    setCheckout(false);
    setSplitEnabled(false);
    setSplitPayments([newSplitPayment(), newSplitPayment()]);
    setError('');
    try {
      const result = await cuentasAbiertasService.detail(id);
      if (requestId === detailRequestRef.current) setDetail(result);
    } catch (cause) {
      if (requestId === detailRequestRef.current) { setError(messageFor(cause)); setDetail(null); }
    }
  };
  useEffect(() => {
    if (!selectedId && !initialAccountId && listing.items?.[0]) {
      void openDetail(listing.items[0].id_cuenta_abierta, null);
    }
  }, [initialAccountId, listing.items, selectedId]);
  useEffect(() => {
    if (idSucursal && Number(initialAccountId) > 0) void openDetail(Number(initialAccountId), null);
  }, [idSucursal, initialAccountId]);
  const refresh = async () => {
    await load();
    if (selectedId) {
      try { setDetail(await cuentasAbiertasService.detail(selectedId)); }
      catch (cause) { setError(messageFor(cause)); }
    }
  };
  const showPrecuenta = async () => {
    setBusy(true);
    try { setPrecuenta(await cuentasAbiertasService.precuenta(detail.id_cuenta_abierta)); setError(''); }
    catch (cause) { setError(messageFor(cause)); }
    finally { setBusy(false); }
  };
  const chosenMethod = methods.find((method) => String(method.id_metodo_pago) === methodId);
  const isCash = Boolean(chosenMethod?.afecta_efectivo);
  const total = Number(detail?.monto_pendiente || 0);
  const change = isCash ? Math.max(0, Number(cashReceived || 0) - total) : 0;
  const splitTotalCents = splitPayments.reduce((sum, payment) => sum + (cents(payment.monto) || 0), 0);
  const splitValid = splitPayments.length >= 2 && splitPayments.length <= 12
    && splitPayments.every((payment) => {
      const amount = cents(payment.monto);
      const method = methods.find((entry) => String(entry.id_metodo_pago) === payment.methodId);
      return amount > 0 && method && (method.afecta_efectivo
        ? cents(payment.cashReceived) >= amount : Boolean(payment.reference.trim()));
    }) && splitTotalCents === cents(detail?.monto_pendiente);
  const canPay = detail?.estado === 'ABIERTA' && Boolean(idSucursal && idUsuario && sessionId)
    && (splitEnabled ? splitValid : Boolean(chosenMethod)
      && (isCash ? Number(cashReceived) >= total : Boolean(reference.trim()))) && !pending;
  const updateSplitPayment = (index, field, value) => setSplitPayments((current) => current.map((payment, position) =>
    position === index ? { ...payment, [field]: value } : payment));
  const charge = async () => {
    if (!canPay || busy) return;
    const facturaPrintWindow = onPrepareChargePrint?.() || null;
    setBusy(true);
    setError('');
    const payload = {
      id_sucursal: Number(idSucursal), id_sesion_caja: Number(sessionId), version: detail.version,
      ...(splitEnabled ? { pagos_divididos: splitPayments.map((payment, index) => {
        const method = methods.find((entry) => String(entry.id_metodo_pago) === payment.methodId);
        return { etiqueta: `Persona ${index + 1}`, monto: (cents(payment.monto) / 100).toFixed(2),
          id_metodo_pago: Number(payment.methodId), ...(method?.afecta_efectivo
            ? { monto_recibido: (cents(payment.cashReceived) / 100).toFixed(2) }
            : { referencia_pago: payment.reference.trim() }) };
      }) } : { id_metodo_pago: Number(methodId),
        ...(isCash ? { monto_recibido: Number(cashReceived).toFixed(2) } : { referencia_pago: reference.trim() }) })
    };
    try {
      const result = await cuentasAbiertasService.charge({ idCuenta: detail.id_cuenta_abierta, idUsuario, payload });
      setPending(null);
      setCheckout(false);
      setDetail((current) => ({ ...current, ...result, estado: 'CERRADA', monto_pendiente: '0.00' }));
      if (Number(result.id_factura)) onChargeConfirmed?.(result, facturaPrintWindow);
      await load();
      try { setDetail(await cuentasAbiertasService.detail(result.id_cuenta_abierta)); }
      catch { setError(`Cobro confirmado en factura #${result.id_factura}. Actualiza el detalle cuando vuelva la conexión.`); }
    } catch (cause) {
      if (facturaPrintWindow && !facturaPrintWindow.closed) facturaPrintWindow.close();
      setPending(cuentasAbiertasService.pending()); setError(messageFor(cause));
    }
    finally { setBusy(false); }
  };
  const recover = async () => {
    if (busy) return;
    const facturaPrintWindow = pending?.operation === 'COBRAR' ? onPrepareChargePrint?.() || null : null;
    setBusy(true);
    setError('');
    try {
      const result = await cuentasAbiertasService.recover({ idUsuario, idSucursal });
      setPending(cuentasAbiertasService.pending());
      if (Number(result?.id_factura)) onChargeConfirmed?.(result, facturaPrintWindow);
      else if (facturaPrintWindow && !facturaPrintWindow.closed) facturaPrintWindow.close();
      else if (Number(result?.id_pedido)) onOrderConfirmed?.(result);
      if (result?.id_cuenta_abierta) {
        setSelectedId(result.id_cuenta_abierta);
        setDetail(null);
        await load();
        try { setDetail(await cuentasAbiertasService.detail(result.id_cuenta_abierta)); }
        catch { setError('Operación confirmada. Actualiza el detalle cuando vuelva la conexión.'); }
      } else {
        await load();
      }
      setCheckout(false);
    } catch (cause) {
      if (facturaPrintWindow && !facturaPrintWindow.closed) facturaPrintWindow.close();
      setPending(cuentasAbiertasService.pending()); setError(messageFor(cause));
    }
    finally { setBusy(false); }
  };

  return (
    <section className="cuentas-abiertas" aria-label="Cuentas abiertas">
      <div className="cuentas-abiertas__toolbar">
        {scopeControl}
        <button type="button" className="btn btn-primary" disabled={!idSucursal || !sessionId || !!pending || sessionLoading}
          onClick={() => onStartAccount({ operation: 'ABRIR', id_sucursal: idSucursal })}>Abrir cuenta</button>
      </div>
      {pending ? <div className="cuentas-abiertas__notice" role="status">
        <span>Hay una operación {pending.operation.toLowerCase()} por conciliar. Conservamos su clave, cuenta, versión y sesión originales.</span>
        <button type="button" onClick={recover} disabled={busy || Number(pending.idUsuario) !== Number(idUsuario) || Number(pending.idSucursal) !== Number(idSucursal)}>
          {busy ? 'Recuperando…' : 'Recuperar resultado'}
        </button>
      </div> : null}
      {sessionError && !sessionId ? <p className="cuentas-abiertas__hint">{sessionError}. Puedes consultar las cuentas.</p> : null}
      {error ? <p className="cuentas-abiertas__error" role="alert">{error}</p> : null}
      <div className="cuentas-abiertas__workspace">
      <div className="cuentas-abiertas__master">
      <div className="cuentas-abiertas__filters">
        <label><span className="visually-hidden">Buscar código de pedido, referencia o cliente</span><input type="search" placeholder="Buscar pedido, referencia o cliente" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <label><span className="visually-hidden">Estado de cuenta</span><select aria-label="Estado de cuenta" value={estado} onChange={(event) => setEstado(event.target.value)}>
          <option value="ABIERTA">Abiertas</option><option value="CERRADA">Cerradas</option><option value="TODAS">Todas</option>
        </select></label>
        <button type="button" onClick={refresh} disabled={loading} aria-label="Actualizar cuentas" title="Actualizar cuentas"><i className="bi bi-arrow-clockwise" aria-hidden="true" /></button>
      </div>
      <div className="cuentas-abiertas__list" aria-busy={loading}>
        {loading ? <span className="cuentas-abiertas__loading" role="status">Actualizando cuentas…</span> : null}
        {listing.items?.map((account) => <article className={`cuentas-abiertas__card ${Number(selectedId) === Number(account.id_cuenta_abierta) ? 'is-selected' : ''}`}
          key={account.id_cuenta_abierta} role="button" tabIndex={0} aria-pressed={Number(selectedId) === Number(account.id_cuenta_abierta)}
          onClick={(event) => void openDetail(account.id_cuenta_abierta, event.currentTarget)}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void openDetail(account.id_cuenta_abierta, event.currentTarget); } }}>
          <div><strong>{accountLabel(account)}</strong><span className={`cuentas-abiertas__state is-${stateTone(account.estado)}`}>{stateLabel(account.estado)}</span></div>
          <p>{account.referencia || 'Sin referencia'} · {account.nombre_cliente || 'Consumidor final'}</p>
          <div className="cuentas-abiertas__card-foot"><span>Desde {dateLabel(account.fecha_apertura)} · {account.pedidos_count} pedidos</span><strong>{formatCurrency(account.monto_pendiente)}</strong></div>
        </article>)}
        {!loading && !error && !listing.items?.length ? <p className="cuentas-abiertas__empty">No hay cuentas para esta búsqueda.</p> : null}
      </div>
      <div className="cuentas-abiertas__pagination">{listing.summary ? <>
        <strong>{listing.summary.cuentas_abiertas} cuentas abiertas</strong><strong>Por cobrar: {formatCurrency(listing.summary.saldo_pendiente)}</strong>
      </> : null}
        {(listing.total || 0) > (listing.page_size || 20) ? <>
        <button type="button" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Anterior</button>
        <span>{page} / {Math.max(1, Math.ceil((listing.total || 0) / (listing.page_size || 20)))}</span>
        <button type="button" disabled={page * (listing.page_size || 20) >= (listing.total || 0) || loading} onClick={() => setPage(page + 1)}>Siguiente</button>
        </> : null}
      </div>
      </div>
      <div className="cuentas-abiertas__detail-slot">
      {detail ? <div className="cuentas-abiertas__backdrop" role="presentation">
        <section ref={detailRef} tabIndex={-1} className="cuentas-abiertas__detail" role={mobileDetail ? 'dialog' : 'region'}
          aria-modal={mobileDetail ? 'true' : undefined} aria-labelledby="cuenta-detail-title">
          <header><div><h2 id="cuenta-detail-title">{accountLabel(detail)} · {detail.referencia || detail.nombre_cliente || 'Consumidor final'}</h2>
            <p>{detail.nombre_cliente || 'Consumidor final'} · Desde {dateLabel(detail.fecha_apertura)}</p></div>
            <span className={`cuentas-abiertas__state is-${stateTone(detail.estado)}`}>{stateLabel(detail.estado)}</span>
            {mobileDetail ? <button type="button" aria-label="Cerrar detalle" onClick={closeDetail}>×</button> : null}</header>
          <div className="cuentas-abiertas__detail-body">
            <h3 className="cuentas-abiertas__consumos-title">Consumos <small>{detail.pedidos?.length || 0} pedidos</small></h3>
            {detail.pedidos?.map((order) => <section className="cuentas-abiertas__order" key={order.id_pedido}>
              <h3><span><i className="bi bi-bell" aria-hidden="true" /> {order.numero_pedido} <small>{dateLabel(order.fecha_hora_pedido)}</small></span>
                <span className="cuentas-abiertas__order-meta"><span className={`cuentas-abiertas__state is-${stateTone(order.estado_preparacion)}`}>{stateLabel(order.estado_preparacion)}</span>
                  <span className={`cuentas-abiertas__state is-${Number(order.monto_pendiente) > 0 ? 'pending' : 'success'}`}>
                    {Number(order.monto_pendiente) > 0 ? 'Pago pendiente' : 'Pagado'}</span><strong>{formatCurrency(order.total)}</strong></span></h3>
              <ul>{order.items?.map((item) => <li key={item.id_detalle_pedido}>
                <span>{item.cantidad} × {item.nombre_item}</span><strong>{formatCurrency(item.total)}</strong>
                {item.configuracion_menu?.complementos?.length ? <small>Salsas: {item.configuracion_menu.complementos.map((entry) => entry.nombre).join(', ')}</small> : null}
                {item.extras?.length ? <small>Extras: {item.extras.map((extra) => `${extra.nombre} × ${extra.cantidad_total}`).join(', ')}</small> : null}
                {item.observacion ? <small>Obs: {item.observacion}</small> : null}
                {Number(item.descuento) > 0 ? <small>Descuento: {formatCurrency(item.descuento)}</small> : null}
              </li>)}</ul>
            </section>)}
            {precuenta ? <section className="cuentas-precuenta-paper" aria-label="Precuenta no fiscal">
              <div className="cuentas-precuenta-paper__heading"><h3>Precuenta no fiscal</h3>
                <button type="button" onClick={() => window.print()}><i className="bi bi-printer" aria-hidden="true" /> Imprimir</button></div>
              <p>{accountLabel(precuenta)} · {dateLabel(precuenta.fecha_apertura)}</p>
              {precuenta.items?.map((item) => <div className="cuentas-precuenta-paper__line" key={item.id_detalle_pedido}>
                <span>{item.numero_pedido} · {item.cantidad} × {item.nombre_item}
                  {item.extras?.length ? ` · ${item.extras.map((extra) => extra.nombre).join(', ')}` : ''}</span><strong>{formatCurrency(item.total)}</strong>
              </div>)}
              <p>Subtotal {formatCurrency(precuenta.subtotal)} · Impuestos {formatCurrency(precuenta.impuestos)} · Descuentos {formatCurrency(precuenta.descuentos)}</p>
              <strong>Total {formatCurrency(precuenta.total)}</strong>
            </section> : null}
            {checkout ? <section className="cuentas-abiertas__checkout">
              <h3>Cobrar saldo consolidado</h3><p>Se emitirá una factura por {formatCurrency(detail.monto_pendiente)} al liquidar el total.</p>
              <label className="cuentas-abiertas__split-toggle"><input type="checkbox" checked={splitEnabled}
                onChange={(event) => setSplitEnabled(event.target.checked)} /> Dividir pago por importes</label>
              {splitEnabled ? <div className="cuentas-abiertas__split-payments">
                {splitPayments.map((payment, index) => {
                  const method = methods.find((entry) => String(entry.id_metodo_pago) === payment.methodId);
                  return <div className="cuentas-abiertas__split-payment" key={index}>
                    <strong>Persona {index + 1}</strong>
                    <label>Monto<input type="number" min="0.01" step="0.01" value={payment.monto}
                      onChange={(event) => updateSplitPayment(index, 'monto', event.target.value)} /></label>
                    <label>Método<select value={payment.methodId} onChange={(event) => updateSplitPayment(index, 'methodId', event.target.value)}>
                      <option value="">Seleccionar</option>{methods.map((entry) => <option key={entry.id_metodo_pago}
                        value={entry.id_metodo_pago}>{entry.nombre}</option>)}
                    </select></label>
                    {method?.afecta_efectivo ? <label>Recibido<input type="number" min={payment.monto || '0'} step="0.01"
                      value={payment.cashReceived} onChange={(event) => updateSplitPayment(index, 'cashReceived', event.target.value)} /></label>
                      : method ? <label>Referencia<input value={payment.reference}
                        onChange={(event) => updateSplitPayment(index, 'reference', event.target.value)} /></label> : null}
                    {splitPayments.length > 2 ? <button type="button" onClick={() => setSplitPayments((current) => current.filter((_, position) => position !== index))}>Quitar</button> : null}
                  </div>;
                })}
                <div className="cuentas-abiertas__split-total">Asignado: {formatCurrency(splitTotalCents / 100)} / {formatCurrency(total)}</div>
                <button type="button" disabled={splitPayments.length >= 12}
                  onClick={() => setSplitPayments((current) => [...current, newSplitPayment()])}>Agregar persona</button>
              </div> : <><VentaPaymentMethods className="cuentas-abiertas__methods"
                options={methods.map((method) => ({ value: String(method.id_metodo_pago), label: method.nombre }))}
                value={methodId} onChange={setMethodId} />
              {isCash ? <label>Efectivo recibido<input type="number" min={total} step="0.01" value={cashReceived} onChange={(event) => setCashReceived(event.target.value)} />
                <button type="button" onClick={() => setCashReceived(total.toFixed(2))}>Monto exacto</button>
                <strong>Cambio estimado: {formatCurrency(change)}</strong></label>
                : chosenMethod ? <label>Referencia de pago<input value={reference} onChange={(event) => setReference(event.target.value)} /></label> : null}</>}
              <button type="button" className="btn btn-primary" disabled={!canPay || busy} onClick={charge}>{busy ? 'Cobrando…' : `Confirmar cobro · ${formatCurrency(detail.monto_pendiente)}`}</button>
            </section> : null}
          </div>
          <div className="cuentas-abiertas__balance">Saldo por cobrar <strong>{formatCurrency(detail.monto_pendiente)}</strong></div>
          <footer>
            {pending && Number(pending.idCuenta) === Number(detail.id_cuenta_abierta) ? <button type="button"
              onClick={recover} disabled={busy || Number(pending.idUsuario) !== Number(idUsuario) || Number(pending.idSucursal) !== Number(idSucursal)}>
              {busy ? 'Recuperando…' : 'Recuperar resultado'}
            </button> : null}
            {detail.estado === 'ABIERTA' ? <>
              <button type="button" disabled={!!pending || !sessionId} onClick={() => onStartAccount({ operation: 'AGREGAR', id_sucursal: idSucursal, account: detail })}><i className="bi bi-plus-lg" aria-hidden="true" /> Agregar consumo</button>
            </> : null}
            <button type="button" onClick={showPrecuenta} disabled={busy}><i className="bi bi-receipt" aria-hidden="true" /> Ver cuenta</button>
            {detail.estado === 'ABIERTA' ? <button type="button" disabled={!!pending || !sessionId} onClick={() => setCheckout(true)}><i className="bi bi-check-circle" aria-hidden="true" /> Cobrar</button> : null}
          </footer>
        </section>
      </div> : <div className="cuentas-abiertas__empty-detail"><strong>Selecciona una cuenta</strong><p>Consulta sus consumos, precuenta y saldo.</p></div>}
      </div>
      </div>
    </section>
  );
}
