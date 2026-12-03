import { useCallback, useEffect, useRef, useState } from 'react';
import { publicMenuBootstrapService } from '../services/publicMenuBootstrapService.js';

export const isRegisteredPublicOrder = (order) =>
  Number.isSafeInteger(order?.id_pedido) &&
  order.id_pedido > 0 &&
  typeof order.numero_ticket === 'string' &&
  Boolean(order.numero_ticket.trim());

export const usePublicOrderRecovery = ({ actions, customerId, pending, submitting, onRecovered }) => {
  const [check, setCheck] = useState({ key: '', loading: false, message: '' });
  const inFlight = useRef(null);
  const autoChecked = useRef(null);

  const checkPendingOrder = useCallback(async () => {
    if (submitting || !actions.isActive() || inFlight.current) return;
    const attempt = actions.checkOrderJournal().pending;
    if (!attempt) return;

    inFlight.current = attempt.key;
    setCheck({ key: attempt.key, loading: true, message: '' });
    let message = 'Todavía no se confirma el registro. Consulta nuevamente el mismo envío.';
    try {
      const order = await publicMenuBootstrapService.recoverOrder(attempt);
      if (isRegisteredPublicOrder(order) && await actions.completeOrder(attempt)) {
        if (actions.isActive()) onRecovered(order, attempt);
      }
    } catch (error) {
      if (error?.status === 409) {
        message = 'Hay un conflicto al verificar tu pedido. Consulta el mismo envío o contacta a la sucursal.';
      } else if (error?.status === 401) {
        message = 'Inicia sesión con la misma cuenta para verificar el envío.';
      } else if (error?.status !== 404) {
        message = 'No pudimos verificar el envío. Vuelve a consultarlo cuando se restablezca la conexión.';
      }
    } finally {
      inFlight.current = null;
      if (actions.isActive()) setCheck({ key: attempt.key, loading: false, message });
    }
  }, [actions, onRecovered, submitting]);

  const closePendingOrder = useCallback(async (confirmedAttempt) => {
    if (submitting || !actions.isActive() || inFlight.current || !confirmedAttempt) return;
    const attempt = actions.checkOrderJournal().pending;
    if (attempt?.key !== confirmedAttempt.key || attempt.branchId !== confirmedAttempt.branchId) return;

    inFlight.current = attempt.key;
    setCheck({ key: attempt.key, loading: true, message: 'Estamos confirmando el cierre del intento.' });
    let message = 'No pudimos confirmar el cierre. Puedes consultar el pedido o volver a intentar el cierre.';
    try {
      const receipt = await publicMenuBootstrapService.closeOrderAttempt(attempt);
      if (receipt?.idempotency_key !== attempt.key ||
          receipt.id_sucursal !== attempt.branchId || receipt.id_cliente !== customerId) return;

      if (receipt.estado_intento === 'REGISTRADO' && isRegisteredPublicOrder(receipt.pedido)) {
        if (await actions.completeOrder(attempt) && actions.isActive()) onRecovered(receipt.pedido, attempt);
      } else if (receipt.estado_intento === 'CERRADO' && receipt.pedido == null) {
        if (await actions.completeClosedOrder(attempt) && actions.isActive()) {
          actions.pushToast({ type: 'info', message: 'Se cerró el intento. Puedes revisar tu carrito antes de volver a pedir.' });
        }
      }
    } catch (error) {
      if (error?.status === 409) {
        message = 'Hay un conflicto con este envío. Consulta el mismo pedido o contacta a la sucursal.';
      } else if (error?.status === 401) {
        message = 'Inicia sesión con la misma cuenta para cerrar el intento.';
      }
    } finally {
      inFlight.current = null;
      if (actions.isActive()) setCheck({ key: attempt.key, loading: false, message });
    }
  }, [actions, customerId, onRecovered, submitting]);

  useEffect(() => {
    if (!pending || submitting || autoChecked.current === pending.key) return;
    autoChecked.current = pending.key;
    void checkPendingOrder();
  }, [checkPendingOrder, pending, submitting]);

  useEffect(() => {
    if (!pending || submitting) return undefined;
    window.addEventListener('online', checkPendingOrder);
    return () => window.removeEventListener('online', checkPendingOrder);
  }, [checkPendingOrder, pending, submitting]);

  return {
    checkPendingOrder,
    closePendingOrder,
    checking: check.key === pending?.key && check.loading,
    message: check.key === pending?.key ? check.message : ''
  };
};
