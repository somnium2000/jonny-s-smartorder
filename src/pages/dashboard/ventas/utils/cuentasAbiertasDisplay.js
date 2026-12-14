export const accountTitle = (account) => [account?.referencia, account?.nombre_cliente]
  .map((value) => String(value || '').trim()).filter(Boolean).join(' · ') || 'Cuenta abierta';

export const accountOrderCode = (account) => account?.numero_pedido_inicial || account?.numero_pedido || '';

export const paymentStateDisplay = (code, name) => {
  const normalized = String(code || '').trim().toUpperCase();
  const labels = {
    PENDIENTE_PAGO: 'Pendiente de pago', PAGADO_CONFIRMADO: 'Pago confirmado',
    PAGO_ANULADO: 'Pago anulado', CANCELADO_POR_NO_PAGO: 'Cancelado por no pago'
  };
  return { label: labels[normalized] || (name || 'Estado de pago no disponible'),
    tone: normalized === 'PAGADO_CONFIRMADO' ? 'success'
      : ['PAGO_ANULADO', 'CANCELADO_POR_NO_PAGO'].includes(normalized) ? 'danger' : 'pending' };
};
