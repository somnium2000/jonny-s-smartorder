import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import AppSelect from '../../../../components/common/AppSelect';
import VentaPaymentMethods from './VentaPaymentMethods';
import ventasService from '../../../../services/ventasService';
import cuentasAbiertasService from '../../../../services/cuentasAbiertasService';
import { accountOrderCode, accountTitle } from '../utils/cuentasAbiertasDisplay';
import { PAYMENT_OPTIONS } from '../hooks/useVentaComposer';
import ClienteQuickCreateModal from './ClienteQuickCreateModal';

const CONTACT_INITIAL = {
  nombre_contacto: '',
  telefono_contacto: '',
  canal: 'LOCAL',
  modalidad: 'CONSUMO_LOCAL',
  observacion_contexto: '',
  observacion_pago: ''
};

const DELIVERY_INITIAL = {
  nombre_receptor: '',
  telefono_receptor: '',
  direccion_entrega: '',
  referencia_entrega: '',
  costo_envio: '',
  observacion_delivery: ''
};

const buildDiscountLabel = (discount) => {
  if (!discount) return 'Sin descuento';
  const type = String(discount.nombre_tipo_descuento || '').toUpperCase();
  const value = Number(discount.valor_descuento ?? 0);
  if (type.includes('PORCENTAJE')) return `${discount.nombre_descuento} (${value.toFixed(2)}%)`;
  return `${discount.nombre_descuento} (L ${value.toFixed(2)})`;
};

const resolveMotivoPagoPendiente = ({ canal, modalidad }) => {
  if (modalidad === 'DELIVERY') return 'DELIVERY_PAGO_PENDIENTE';
  if (canal === 'TELEFONO') return 'PEDIDO_POR_LLAMADA';
  if (canal === 'WHATSAPP') return 'PEDIDO_POR_WHATSAPP';
  if (modalidad === 'RECOGER') return 'CLIENTE_PAGARA_AL_RETIRAR';
  if (modalidad === 'CONSUMO_LOCAL') return 'CLIENTE_EN_LOCAL';
  return 'AUTORIZADO_POR_CAJERO';
};

const normalizeOptionalText = (value) => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text || null;
};

const normalizePhoneText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const normalizePhoneDigits = (value) => String(value || '').replace(/\D/g, '');

const cleanMoneyInput = (value) => {
  const cleaned = String(value || '').replace(/[^\d.]/g, '');
  const [integerPart, ...decimalParts] = cleaned.split('.');
  const decimals = decimalParts.join('');
  if (cleaned.startsWith('.') && decimals) return `0.${decimals.slice(0, 2)}`;
  return decimalParts.length
    ? `${integerPart}.${decimals.slice(0, 2)}`
    : integerPart;
};

const isGenericComplementError = (error) => {
  const message = String(error?.message || error?.data?.message || '').toLowerCase();
  return message.includes('complementos requeridos') && message.includes('este item');
};

const resolveSubmitErrorMessage = (error, fallback) => {
  const code = String(error?.code || error?.data?.code || '').trim().toUpperCase();
  const message = String(
    typeof error === 'string' ? error : (error?.message || error?.data?.message || fallback || '')
  ).trim();
  if (code === 'VENTAS_DESCUENTO_ITEM_NO_APLICA' || message.toLowerCase().includes('el descuento no aplica')) {
    return 'El descuento seleccionado ya no aplica a uno de los items. Revisa los descuentos del carrito e intenta nuevamente.';
  }
  return message || fallback;
};

const normalizeOptionSearchText = (cliente) => [
  cliente.label,
  cliente.nombre_cliente,
  cliente.nombre,
  cliente.apellido,
  cliente.telefono,
  cliente.id_telefono,
  cliente.dni,
  cliente.rtn,
  cliente.tipo_cliente,
  cliente.correo,
  cliente.id_correo
].filter(Boolean).join(' ');

const buildClienteHelperText = (cliente = {}) => {
  if (cliente.es_consumidor_final) return 'Venta sin cliente registrado';
  return [
    cliente.telefono,
    cliente.dni || cliente.rtn,
    cliente.tipo_cliente
  ].map((value) => String(value || '').trim()).filter(Boolean).join(' · ');
};

export default function VentaFinalizarOperacionModal({
  open,
  inline = false,
  checkoutActionHost = null,
  blocked = false,
  panelRef = null,
  composer,
  saving,
  onClose,
  onCompleted,
  onCreatePedidoPendiente,
  onConfirmAccount,
  accountBusy = false,
  accountError = '',
  accountPending = null,
  onRecoverAccount,
  onDeliveryCostChange,
  onClientesRefresh,
  onClienteCatalogUpsert,
  clientesMeta = { limit: 100, has_more: false },
  clientsLoading = false,
  clientsStatus = 'idle',
  clientsError = '',
  pendingContextLoading = false,
  pendingContextMessage = '',
  onNotify
}) {
  const [activeTab, setActiveTab] = useState('pagar');
  const [openAccounts, setOpenAccounts] = useState([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountsError, setAccountsError] = useState('');
  const [accountsTotal, setAccountsTotal] = useState(0);
  const [accountSearch, setAccountSearch] = useState('');
  const deferredAccountSearch = useDeferredValue(accountSearch);
  const [accountChoice, setAccountChoice] = useState('new');
  const [selectedAccount, setSelectedAccount] = useState(null);
  const [accountReference, setAccountReference] = useState('');
  const [contact, setContact] = useState(CONTACT_INITIAL);
  const [delivery, setDelivery] = useState(DELIVERY_INITIAL);
  const [localError, setLocalError] = useState('');
  const [submitDialogError, setSubmitDialogError] = useState('');
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [quickCreateSearch, setQuickCreateSearch] = useState('');
  const [clientSearch, setClientSearch] = useState('');
  const [phoneSaveDialog, setPhoneSaveDialog] = useState({
    open: false,
    pendingAction: '',
    telefono: '',
    cliente: null,
    saving: false,
    error: ''
  });
  const [phoneSaveSuccessDialog, setPhoneSaveSuccessDialog] = useState({
    open: false,
    pendingAction: '',
    telefono: ''
  });
  const [paidSubmitting, setPaidSubmitting] = useState(false);
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitPeople, setSplitPeople] = useState(2);
  const [splitAssignments, setSplitAssignments] = useState({});
  const [pendingSubmitting, setPendingSubmitting] = useState(false);
  const paidSubmittingRef = useRef(false);
  const pendingSubmittingRef = useRef(false);
  const paidErrorPendingRef = useRef(false);
  const lastAutoPhoneRef = useRef('');
  const lastAutoNameRef = useRef('');
  const lastClientSearchRequestRef = useRef(null);
  const phoneSaveAskedRef = useRef(new Set());
  const phoneSaveBypassRef = useRef(false);
  const isSubmitting = saving || paidSubmitting || pendingSubmitting || accountBusy;
  useEffect(() => {
    if (!open || activeTab !== 'cuenta' || !composer.selectedSucursalId) return undefined;
    let active = true;
    setAccountsLoading(true);
    cuentasAbiertasService.list({ id_sucursal: composer.selectedSucursalId, estado: 'ABIERTA', q: deferredAccountSearch, page: 1, page_size: 50 })
      .then((response) => { if (active) { setOpenAccounts(response.items || []); setAccountsTotal(Number(response.total || 0)); setAccountsError(''); } })
      .catch(() => { if (active) { setOpenAccounts([]); setAccountsTotal(0); setAccountsError('No se pudieron cargar las cuentas de esta sucursal.'); } })
      .finally(() => { if (active) setAccountsLoading(false); });
    return () => { active = false; };
  }, [activeTab, composer.selectedSucursalId, deferredAccountSearch, open]);
  const chooseExistingAccount = async (id) => {
    if (!onConfirmAccount || isSubmitting) return;
    setAccountsLoading(true);
    try {
      const account = await cuentasAbiertasService.detail(id);
      if (Number(account.id_sucursal) !== Number(composer.selectedSucursalId) || account.estado !== 'ABIERTA') {
        throw new Error('La cuenta ya no está abierta en esta sucursal.');
      }
      setSelectedAccount(account);
      setAccountChoice('existing');
      setAccountsError('');
    } catch (error) { setAccountsError(error.message || 'No se pudo abrir la cuenta.'); }
    finally { setAccountsLoading(false); }
  };
  const resetPaymentDraft = composer.resetPaymentDraft;
  const handleModalClose = useCallback(() => {
    if (!inline) resetPaymentDraft?.();
    onClose();
  }, [inline, onClose, resetPaymentDraft]);

  const deliveryCost = useMemo(() => {
    if (!String(delivery.costo_envio || '').trim()) return 0;
    const parsed = Number(delivery.costo_envio);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }, [delivery.costo_envio]);

  const requestClientes = useCallback((rawSearch = '', { force = false } = {}) => {
    if (!open) return undefined;
    const query = String(rawSearch || '').trim();
    const requestKey = `${query}:100`;
    if (!force && lastClientSearchRequestRef.current === requestKey) return undefined;
    lastClientSearchRequestRef.current = requestKey;
    return onClientesRefresh?.({ search: query, limit: 100, force, noCache: true }).catch((error) => {
      if (lastClientSearchRequestRef.current === requestKey) {
        lastClientSearchRequestRef.current = null;
      }
      return Promise.reject(error);
    });
  }, [onClientesRefresh, open]);

  useEffect(() => {
    if (!open) {
      lastClientSearchRequestRef.current = null;
      if (!inline) {
        setClientSearch('');
        void onClientesRefresh?.({ search: '', limit: 100, noCache: true });
      }
      return undefined;
    }
    const query = clientSearch.trim();
    if (query && query.length < 2 && !/^\d+$/.test(query)) return undefined;
    const timer = setTimeout(() => {
      void requestClientes(query).catch(() => null);
    }, query ? 250 : 0);
    return () => clearTimeout(timer);
  }, [clientSearch, inline, onClientesRefresh, open, requestClientes]);

  useEffect(() => {
    if (!open) return;
    const selectedValue = String(composer.selectedClient || '');
    if (!selectedValue) return;

    const selected = (Array.isArray(composer.clientes) ? composer.clientes : []).find((cliente) => {
      const clienteValue = String(cliente?.value ?? cliente?.id_cliente ?? '');
      return clienteValue === selectedValue;
    });
    if (!selected || selected.es_consumidor_final) return;

    const nextPhone = normalizePhoneText(selected.telefono);
    const nextName = normalizeOptionalText(
      selected?.label ||
      selected?.nombre_cliente ||
      [selected?.nombre, selected?.apellido].filter(Boolean).join(' ')
    );
    if (!nextPhone && !nextName) return;

    setContact((current) => {
      const currentPhone = normalizePhoneText(current.telefono_contacto);
      const currentName = normalizeOptionalText(current.nombre_contacto);
      const phoneLockedByUser = currentPhone && currentPhone !== lastAutoPhoneRef.current;
      const nameLockedByUser = currentName && currentName !== lastAutoNameRef.current;
      if (phoneLockedByUser && nameLockedByUser) return current;
      if (nextPhone && !phoneLockedByUser) lastAutoPhoneRef.current = nextPhone;
      if (nextName && !nameLockedByUser) lastAutoNameRef.current = nextName;
      return {
        ...current,
        telefono_contacto: phoneLockedByUser ? current.telefono_contacto : nextPhone,
        nombre_contacto: nameLockedByUser ? current.nombre_contacto : (nextName || current.nombre_contacto)
      };
    });
  }, [composer.clientes, composer.selectedClient, open]);

  useEffect(() => {
    if (!open) return;
    onDeliveryCostChange?.(activeTab === 'pendiente' && contact.modalidad === 'DELIVERY' ? deliveryCost : 0);
  }, [activeTab, contact.modalidad, deliveryCost, onDeliveryCostChange, open]);

  useEffect(() => {
    if (!open || activeTab !== 'pagar') return;
  }, [activeTab, open]);

  useEffect(() => {
    if (!open || activeTab !== 'pagar' || contact.modalidad !== 'DELIVERY') return;
    setContact((current) => ({
      ...current,
      modalidad: 'CONSUMO_LOCAL'
    }));
    setDelivery(DELIVERY_INITIAL);
    onDeliveryCostChange?.(0);
  }, [activeTab, contact.modalidad, onDeliveryCostChange, open]);

  useEffect(() => {
    if (!open) return undefined;

    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !isSubmitting) handleModalClose();
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [handleModalClose, isSubmitting, open]);

  useEffect(() => {
    if (open || inline) return;
    paidSubmittingRef.current = false;
    pendingSubmittingRef.current = false;
    setPaidSubmitting(false);
    setPendingSubmitting(false);
    setSubmitDialogError('');
    paidErrorPendingRef.current = false;
    lastAutoPhoneRef.current = '';
    lastAutoNameRef.current = '';
    phoneSaveAskedRef.current = new Set();
    phoneSaveBypassRef.current = false;
    setActiveTab('pagar');
    setContact(CONTACT_INITIAL);
    setDelivery(DELIVERY_INITIAL);
    setPhoneSaveDialog({ open: false, pendingAction: '', telefono: '', cliente: null, saving: false, error: '' });
    setPhoneSaveSuccessDialog({ open: false, pendingAction: '', telefono: '' });
  }, [inline, open]);

  useEffect(() => {
    if (!open || !paidErrorPendingRef.current || !composer.submitError) return;
    paidErrorPendingRef.current = false;
    setSubmitDialogError(resolveSubmitErrorMessage(composer.submitError, 'No se pudo registrar la venta.'));
  }, [composer.submitError, open]);

  if (!open) return null;

  const setContactField = (field, value) => {
    setContact((current) => ({ ...current, [field]: value }));
    setLocalError('');
  };

  const setDeliveryField = (field, value) => {
    setDelivery((current) => ({ ...current, [field]: value }));
    setLocalError('');
  };

  const shouldAskToSaveClientPhone = (pendingAction) => {
    if (phoneSaveBypassRef.current) {
      phoneSaveBypassRef.current = false;
      return false;
    }
    if (!hasRegisteredClient) return false;
    if (normalizePhoneText(selectedCliente?.telefono)) return false;
    const telefono = normalizePhoneText(contact.telefono_contacto);
    const telefonoDigits = normalizePhoneDigits(telefono);
    if (telefonoDigits.length !== 8) return false;
    const key = `${selectedClienteId}:${telefonoDigits}`;
    if (phoneSaveAskedRef.current.has(key)) return false;
    phoneSaveAskedRef.current.add(key);
    setPhoneSaveDialog({
      open: true,
      pendingAction,
      telefono,
      cliente: selectedCliente,
      saving: false,
      error: ''
    });
    return true;
  };

  const continuePhoneSaveAction = (pendingAction) => {
    phoneSaveBypassRef.current = true;
    if (pendingAction === 'pagar') {
      void handlePaidSubmit();
      return;
    }
    void handlePendingSubmit();
  };

  const handlePhoneSaveCancel = () => {
    setPhoneSaveDialog({ open: false, pendingAction: '', telefono: '', cliente: null, saving: false, error: '' });
  };

  const handlePhoneSaveSkip = () => {
    const pendingAction = phoneSaveDialog.pendingAction;
    setPhoneSaveDialog({ open: false, pendingAction: '', telefono: '', cliente: null, saving: false, error: '' });
    continuePhoneSaveAction(pendingAction);
  };

  const handlePhoneSaveSuccessContinue = () => {
    const pendingAction = phoneSaveSuccessDialog.pendingAction;
    setPhoneSaveSuccessDialog({ open: false, pendingAction: '', telefono: '' });
    continuePhoneSaveAction(pendingAction);
  };

  const handlePhoneSaveConfirm = async () => {
    const pendingAction = phoneSaveDialog.pendingAction;
    const telefono = phoneSaveDialog.telefono;
    try {
      setPhoneSaveDialog((current) => ({ ...current, saving: true, error: '' }));
      await ventasService.guardarTelefonoCliente(selectedClienteId, { telefono });
      await onClientesRefresh?.({ search: String(selectedClienteId), limit: 20 });
      setPhoneSaveDialog({ open: false, pendingAction: '', telefono: '', cliente: null, saving: false, error: '' });
      setPhoneSaveSuccessDialog({ open: true, pendingAction, telefono });
    } catch (error) {
      const status = Number(error?.status ?? error?.data?.status ?? 0);
      const code = String(error?.code || error?.data?.code || '').trim().toUpperCase();
      if (status === 409 && code === 'CLIENTE_TELEFONO_EXISTENTE') {
        await onClientesRefresh?.({ search: String(selectedClienteId), limit: 20 });
        setPhoneSaveDialog({ open: false, pendingAction: '', telefono: '', cliente: null, saving: false, error: '' });
        continuePhoneSaveAction(pendingAction);
        return;
      }

      const message = resolveSubmitErrorMessage(error, 'No se pudo guardar el telefono del cliente.');
      setPhoneSaveDialog((current) => ({
        ...current,
        saving: false,
        error: status === 403
          ? 'No tienes permiso para actualizar el telefono de este cliente. Puedes continuar sin guardar.'
          : message
      }));
    }
  };

  const validateCommon = () => {
    if (!composer.validateBaseSale()) return false;
    if (
      activeTab === 'pendiente' &&
      typeof composer.validateComplementosForPending === 'function' &&
      !composer.validateComplementosForPending({ openSelector: true })
    ) {
      return false;
    }

    if (activeTab === 'pendiente' && contact.modalidad === 'DELIVERY') {
      const hasDeliveryCost = Boolean(String(delivery.costo_envio || '').trim());
      const parsedCost = Number(delivery.costo_envio);
      if (hasDeliveryCost && (!Number.isFinite(parsedCost) || parsedCost < 0)) {
        setLocalError('Costo de envio debe ser numerico y mayor o igual a 0.');
        return false;
      }
    }

    return true;
  };

  const handlePaidSubmit = async () => {
    if (paidSubmittingRef.current || saving) return;
    const cartLines = Array.isArray(composer.cart) ? composer.cart : [];
    const assignments = cartLines.map((line) => Number(splitAssignments[line.cartKey] || 0));
    if (splitEnabled && (cartLines.length < 2 || assignments.some((person) => person < 1 || person > splitPeople)
      || new Set(assignments).size < 2)) {
      setLocalError('Asigna todas las líneas a por lo menos dos personas para dividir la cuenta.');
      return;
    }
    if (shouldAskToSaveClientPhone('pagar')) return;
    paidSubmittingRef.current = true;
    setPaidSubmitting(true);
    setLocalError('');
    setSubmitDialogError('');
    paidErrorPendingRef.current = true;
    try {
      const response = await composer.submitPaidSale({
        ...(splitEnabled ? { cuentaDividida: Array.from({ length: splitPeople }, (_, index) => ({
          etiqueta: `Persona ${index + 1}`, orden: index + 1,
          items: cartLines.flatMap((line, lineIndex) => assignments[lineIndex] === index + 1
            ? [{ line_index: lineIndex }] : [])
        })).filter((division) => division.items.length > 0) } : {}),
        contacto: {
          nombre_contacto: resolvedContactName,
          telefono_contacto: normalizeOptionalText(contact.telefono_contacto),
          dni: null,
          rtn: null,
          correo: null
        },
        contexto: {
          canal: contact.canal,
          modalidad: contact.modalidad,
          observacion_contexto: normalizeOptionalText(contact.observacion_contexto)
        }
      });
      if (response) {
        setSplitEnabled(false);
        setSplitPeople(2);
        setSplitAssignments({});
        paidErrorPendingRef.current = false;
        if (onCompleted) onCompleted();
        else onClose();
      }
    } finally {
      paidSubmittingRef.current = false;
      setPaidSubmitting(false);
    }
  };

  const handlePendingSubmit = async () => {
    if (pendingSubmittingRef.current || saving) return;
    pendingSubmittingRef.current = true;
    setPendingSubmitting(true);
    setLocalError('');
    setSubmitDialogError('');

    try {
      if (!validateCommon()) return;
      if (shouldAskToSaveClientPhone('pendiente')) return;

      const modalidad = contact.modalidad;
      const canal = contact.canal;
      const payload = composer.buildPedidoPendientePayload({
        contacto: {
          nombre_contacto: resolvedContactName,
          telefono_contacto: normalizeOptionalText(contact.telefono_contacto),
          dni: null,
          rtn: null,
          correo: null
        },
        contexto: {
          canal,
          modalidad,
          observacion_contexto: normalizeOptionalText(contact.observacion_contexto)
        },
        pagoPendiente: {
          motivo: resolveMotivoPagoPendiente({ canal, modalidad }),
          observacion_pago: normalizeOptionalText(contact.observacion_pago)
        },
        delivery: modalidad === 'DELIVERY'
          ? {
              costo_envio: normalizeOptionalText(delivery.costo_envio) === null ? null : deliveryCost,
              nombre_receptor: normalizeOptionalText(delivery.nombre_receptor),
              telefono_receptor: normalizeOptionalText(delivery.telefono_receptor),
              direccion_entrega: normalizeOptionalText(delivery.direccion_entrega),
              referencia_entrega: normalizeOptionalText(delivery.referencia_entrega),
              observacion_delivery: normalizeOptionalText(delivery.observacion_delivery)
            }
          : null
      });

      await onCreatePedidoPendiente(payload);
      composer.resetComposer({ preserveSucursal: true, preserveSession: true });
      setContact(CONTACT_INITIAL);
      setDelivery(DELIVERY_INITIAL);
      lastAutoPhoneRef.current = '';
      onDeliveryCostChange?.(0);
      if (onCompleted) onCompleted();
      else onClose();
    } catch (error) {
      if (isGenericComplementError(error) && typeof composer.validateComplementosForPending === 'function') {
        const blockedByComposer = !composer.validateComplementosForPending({ openSelector: true });
        setLocalError(blockedByComposer ? '' : (error?.message || 'No se pudo crear el pedido pendiente.'));
      } else {
        setSubmitDialogError(resolveSubmitErrorMessage(error, 'No se pudo crear el pedido pendiente.'));
      }
    } finally {
      pendingSubmittingRef.current = false;
      setPendingSubmitting(false);
    }
  };

  const selectedPayment = PAYMENT_OPTIONS.find((option) => option.key === composer.paymentMethod) || PAYMENT_OPTIONS[0];
  const totalWithDelivery = composer.total + (activeTab === 'pendiente' && contact.modalidad === 'DELIVERY' ? deliveryCost : 0);
  const lineDiscountValue = Number(composer.lineDiscountValue || 0);
  const globalDiscountValue = Number(composer.globalDiscountValue || 0);
  const totalDiscountValue = Number(composer.totalDiscountValue ?? composer.discountValue ?? 0);
  const extrasSubtotal = Number(composer.extrasSubtotal || 0);
  const baseSubtotal = Number(composer.baseSubtotal ?? Math.max(Number(composer.subtotal || 0) - extrasSubtotal, 0));
  const shouldShowExtrasBreakdown = extrasSubtotal > 0;
  const shouldShowDiscountBreakdown = lineDiscountValue > 0 || globalDiscountValue > 0 || totalDiscountValue > 0;
  const cartCount = Number(composer.cartCount ?? composer.cart?.length ?? 0) || 0;
  const splitPersonAssignments = (composer.cart || []).map((line) => Number(splitAssignments[line.cartKey] || 0));
  const splitReady = !splitEnabled || ((composer.cart || []).length >= 2
    && splitPersonAssignments.every((person) => person >= 1 && person <= splitPeople)
    && new Set(splitPersonAssignments).size >= 2);
  const clienteOptions = (Array.isArray(composer.clientes) ? composer.clientes : []).map((cliente) => ({
    value: String(cliente.value ?? cliente.id_cliente ?? ''),
    label: String(cliente.label ?? cliente.nombre_cliente ?? 'Cliente'),
    helperText: buildClienteHelperText(cliente),
    searchText: normalizeOptionSearchText(cliente)
  }));
  const selectedCliente = (Array.isArray(composer.clientes) ? composer.clientes : []).find((cliente) => {
    const clienteValue = String(cliente?.value ?? cliente?.id_cliente ?? '');
    return clienteValue === String(composer.selectedClient || '');
  });
  const selectedClienteId = Number.parseInt(String(selectedCliente?.id_cliente ?? selectedCliente?.value ?? ''), 10);
  const hasRegisteredClient = Boolean(
    selectedCliente &&
    !selectedCliente.es_consumidor_final &&
    Number.isInteger(selectedClienteId) &&
    selectedClienteId > 0
  );
  const selectedClienteLabel = normalizeOptionalText(
    selectedCliente?.label ||
    selectedCliente?.nombre_cliente ||
    [selectedCliente?.nombre, selectedCliente?.apellido].filter(Boolean).join(' ')
  );
  const resolvedContactName = normalizeOptionalText(contact.nombre_contacto) || selectedClienteLabel;
  const isReadyToSubmit = activeTab === 'pagar' && composer.canSubmit && splitReady;
  const canalOptions = [
    { value: 'LOCAL', label: 'LOCAL' },
    { value: 'TELEFONO', label: 'TELEFONO' },
    { value: 'WHATSAPP', label: 'WHATSAPP' }
  ];
  const modalidadOptions = activeTab === 'pendiente'
    ? [
        { value: 'CONSUMO_LOCAL', label: 'CONSUMO_LOCAL' },
        { value: 'RECOGER', label: 'RECOGER' },
        { value: 'DELIVERY', label: 'DELIVERY' }
      ]
    : [
        { value: 'CONSUMO_LOCAL', label: 'CONSUMO_LOCAL' },
        { value: 'RECOGER', label: 'RECOGER' }
      ];
  const paymentOptions = PAYMENT_OPTIONS.map((option) => ({
    value: option.key,
    label: inline && option.key === 'transferencia' ? 'Transferencia' : option.label
  }));
  const paymentLabel = inline && selectedPayment.key === 'transferencia'
    ? 'Transferencia'
    : selectedPayment.label;
  const discountOptions = [
    { value: '', label: 'Sin descuento' },
    ...composer.descuentoGlobalOptions.map((discount) => ({
      value: String(discount.id_descuento_catalogo),
      label: buildDiscountLabel(discount)
    }))
  ];

  const handleClienteCreated = ({ id_cliente: idCliente, label, cliente }) => {
    const localCliente = {
      ...(cliente && typeof cliente === 'object' ? cliente : {}),
      id_cliente: idCliente || cliente?.id_cliente,
      nombre_cliente: cliente?.nombre_cliente || label
    };
    const selected = onClienteCatalogUpsert?.(localCliente) || {
      ...localCliente,
      value: String(localCliente.id_cliente || ''),
      label: String(localCliente.nombre_cliente || label || '').trim()
    };
    if (selected?.value) {
      handleClienteChange(String(selected.value), [selected, ...(composer.clientes || [])]);
    }
    setQuickCreateOpen(false);
    const refreshSearch = String(idCliente || selected?.id_cliente || '').trim();
    if (!refreshSearch) return;
    void requestClientes(refreshSearch, { force: true })
      .then((refreshedClientes) => {
        const refreshed = (Array.isArray(refreshedClientes) ? refreshedClientes : []).find(
          (item) => Number(item?.id_cliente) === Number(idCliente)
        );
        if (refreshed?.value) handleClienteChange(String(refreshed.value), refreshedClientes);
      })
      .catch(() => {
        onNotify?.(
          'CLIENTE CREADO',
          'El cliente fue creado y seleccionado, pero no se pudo actualizar el catalogo. Puedes reintentar la busqueda.',
          'warning'
        );
      });
  };

  const handleClienteChange = (value, sourceClientes = composer.clientes) => {
    const nextValue = String(value || '');
    composer.setSelectedClient(nextValue);
    const selected = (Array.isArray(sourceClientes) ? sourceClientes : []).find((cliente) => {
      const clienteValue = String(cliente?.value ?? cliente?.id_cliente ?? '');
      return clienteValue === nextValue;
    });
    if (!selected || selected.es_consumidor_final) return;
    const nextPhone = normalizePhoneText(selected.telefono);
    if (!nextPhone) return;

    setContact((current) => {
      const currentPhone = normalizePhoneText(current.telefono_contacto);
      if (currentPhone && currentPhone !== lastAutoPhoneRef.current) return current;
      lastAutoPhoneRef.current = nextPhone;
      return {
        ...current,
        telefono_contacto: nextPhone
      };
    });
  };

  const handleCashReceivedChange = (event) => {
    composer.setCashReceived(cleanMoneyInput(event.target.value));
  };

  return (
    <div
      className={inline ? 'ventas-finalizar-inline' : 'ventas-modal-backdrop ventas-finalizar-modal-backdrop'}
      role={inline ? undefined : 'presentation'}
      inert={blocked ? true : undefined}
      style={!inline && composer.complementModal.open ? { zIndex: 4100 } : undefined}
    >
      <section
        ref={panelRef}
        className="ventas-modal-card ventas-finalizar-modal"
        role={inline ? 'region' : 'dialog'}
        tabIndex={inline ? -1 : undefined}
        aria-modal={inline ? undefined : true}
        aria-labelledby="ventas-finalizar-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="ventas-modal-header ventas-finalizar-modal__header">
          <div className="ventas-finalizar-modal__header-main">
            <span className="ventas-finalizar-modal__header-icon" aria-hidden="true">
              <i className="bi bi-receipt-cutoff" />
            </span>
            <div className="ventas-finalizar-modal__header-copy">
              <h5 id="ventas-finalizar-title">Finalizar operacion</h5>
              <p>Revisa los datos de la venta y selecciona como deseas completarla.</p>
            </div>
          </div>
          <button type="button" className="ventas-modal__close-btn" onClick={handleModalClose} disabled={isSubmitting} aria-label={inline ? 'Volver al catálogo' : 'Cerrar'}>
            <i className={`bi ${inline ? 'bi-arrow-left' : 'bi-x-lg'}`} aria-hidden="true" />
          </button>
        </header>

        <div className="ventas-finalizar-modal__tabs" role="tablist" aria-label="Tipo de operacion">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pagar'}
            className={activeTab === 'pagar' ? 'is-active' : ''}
            data-testid="ventas-finalizar-tab-pagar"
            onClick={() => setActiveTab('pagar')}
          >
            <i className="bi bi-credit-card" /> Pagar ahora
          </button>
          <button
            type="button" role="tab" aria-selected={activeTab === 'cuenta'}
            className={activeTab === 'cuenta' ? 'is-active' : ''}
            onClick={() => setActiveTab('cuenta')}
          ><i className="bi bi-layers" /> Cuenta abierta</button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pendiente'}
            className={activeTab === 'pendiente' ? 'is-active' : ''}
            data-testid="ventas-finalizar-tab-pendiente"
            onClick={() => setActiveTab('pendiente')}
          >
            <i className="bi bi-clock-history" /> Pago pendiente
          </button>
        </div>

        <div className={`ventas-modal-body ventas-finalizar-modal__body ${activeTab === 'cuenta' ? 'is-account-choice' : ''}`}>
          {activeTab === 'cuenta' ? <div className="ventas-account-choice">
            <div className="ventas-account-choice__modes" role="group" aria-label="Tipo de cuenta">
              <button type="button" className={accountChoice === 'new' ? 'is-selected' : ''} aria-pressed={accountChoice === 'new'}
                onClick={() => setAccountChoice('new')}>Nueva cuenta</button>
              <button type="button" className={accountChoice === 'existing' ? 'is-selected' : ''} aria-pressed={accountChoice === 'existing'}
                onClick={() => setAccountChoice('existing')}>Cuenta existente</button>
            </div>
            {accountChoice === 'new' ? <>
              <label className="ventas-create-modal__field"><span>Referencia de la cuenta</span>
                <input value={accountReference} onChange={(event) => setAccountReference(event.target.value)}
                  maxLength={120} placeholder="Ej. Mesa 4" data-testid="ventas-cuenta-referencia" /></label>
              <AppSelect label="Cliente" value={composer.selectedClient} options={clienteOptions}
                onChange={handleClienteChange} searchable searchPlaceholder="Buscar cliente..."
                className="app-select--compact app-select--warm" />
              <p>El carrito será el primer consumo de la cuenta.</p>
            </> : <>
              <label className="ventas-create-modal__field"><span>Buscar cuenta de esta sucursal</span>
                <input type="search" value={accountSearch} onChange={(event) => setAccountSearch(event.target.value)}
                  placeholder="Código PED, mesa, referencia o cliente" /></label>
              {selectedAccount ? <p className="ventas-account-choice__selected">Seleccionada: <strong>{accountTitle(selectedAccount)}</strong> · {accountOrderCode(selectedAccount)} · Saldo {composer.formatCurrency(selectedAccount.monto_pendiente)}</p> : null}
            {accountsLoading ? <p>Cargando cuentas…</p> : null}
            {accountsError ? <p role="alert">{accountsError}</p> : null}
            <div className="ventas-account-choice__list">
              {openAccounts.map((account) => <button type="button" key={account.id_cuenta_abierta}
                className={selectedAccount?.id_cuenta_abierta === account.id_cuenta_abierta ? 'is-selected' : ''}
                aria-pressed={selectedAccount?.id_cuenta_abierta === account.id_cuenta_abierta}
                disabled={accountsLoading || isSubmitting || !composer.canContinue}
                onClick={() => void chooseExistingAccount(account.id_cuenta_abierta)}>
                <strong>{accountTitle(account)}</strong>
                <span>{accountOrderCode(account)} · {composer.formatCurrency(account.monto_pendiente)}</span>
              </button>)}
              {!accountsLoading && !accountsError && !openAccounts.length ? <p>No hay cuentas abiertas en esta sucursal.</p> : null}
            </div>
            {accountsTotal > 50 ? <small>Mostrando 50 de {accountsTotal}. Busca para encontrar otra cuenta.</small> : null}
            </>}
            {accountError ? <p role="alert" className="ventas-create-modal__error">{accountError}</p> : null}
            {accountPending ? <button type="button" onClick={onRecoverAccount} disabled={accountBusy}>Recuperar operación pendiente</button> : null}
            <div className="ventas-account-choice__balance">
              <span>Saldo anterior <strong>{composer.formatCurrency(accountChoice === 'existing' ? selectedAccount?.monto_pendiente || 0 : 0)}</strong></span>
              <span>Nuevo consumo <strong>{composer.formatCurrency(composer.total)}</strong></span>
              <span>Saldo resultante <strong>{composer.formatCurrency(Number(accountChoice === 'existing' ? selectedAccount?.monto_pendiente || 0 : 0) + composer.total)}</strong></span>
            </div>
          </div> : null}
          <div className="ventas-finalizar-modal__context" aria-label="Contexto de la venta">
            <div><i className="bi bi-basket2" /><span>Items</span><strong>{cartCount}</strong></div>
            <div><i className="bi bi-cash-stack" /><span>Total</span><strong>{composer.formatCurrency(totalWithDelivery)}</strong></div>
            <div><i className="bi bi-person" /><span>Cliente</span><strong>{selectedClienteLabel || 'Consumidor final'}</strong></div>
            {composer.selectedSucursalLabel ? (
              <div><i className="bi bi-shop" /><span>Sucursal</span><strong>{composer.selectedSucursalLabel}</strong></div>
            ) : null}
          </div>

          <div className="ventas-finalizar-modal__workspace">
            <div className="ventas-finalizar-modal__form-column">
          {activeTab === 'pagar' ? (
            <section className="ventas-finalizar-modal__section">
              <div className="ventas-finalizar-modal__section-heading">
                <span><i className="bi bi-credit-card-2-front" /></span>
                <div><strong>Pago</strong><small>Selecciona el metodo y completa sus datos.</small></div>
              </div>
              <div className="ventas-finalizar-modal__grid">
                <div className="ventas-finalizar-modal__field-wide">
                  <div className="ventas-finalizar-modal__payment-label-row">
                    <span className="ventas-finalizar-modal__field-label">Método de pago</span>
                    <label className="ventas-finalizar-modal__split-toggle"><input type="checkbox" checked={splitEnabled}
                      onChange={(event) => setSplitEnabled(event.target.checked)} /> Dividir artículos</label>
                  </div>
                  <VentaPaymentMethods className="ventas-finalizar-modal__choice-row"
                    options={paymentOptions} value={composer.paymentMethod} onChange={composer.setPaymentMethod} />
                </div>

                {composer.paymentMethod === 'efectivo' ? (
                  <div className="ventas-finalizar-inline__cash-field">
                    {inline ? <div className="ventas-finalizar-inline__cash-label-row">
                      <span>Monto recibido</span>
                      <button type="button" className="ventas-finalizar-inline__exact"
                        onClick={() => composer.setCashReceived(composer.total.toFixed(2))}>Monto exacto</button>
                    </div> : null}
                    <label className="ventas-create-modal__field">
                      <span className={inline ? 'visually-hidden' : ''}>Monto recibido</span>
                      <div className="ventas-finalizar-modal__money-field">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={composer.cashReceived}
                          data-testid="ventas-pago-monto-recibido"
                          placeholder="0.00"
                          onChange={handleCashReceivedChange}
                          className="ventas-finalizar-modal__money-input"
                        />
                      </div>
                    </label>
                  </div>
                ) : (
                  <label className="ventas-create-modal__field">
                    <span>Referencia</span>
                    <input
                      type="text"
                      value={composer.referenciaPago}
                      onChange={(event) => composer.setReferenciaPago(event.target.value)}
                      required
                    />
                  </label>
                )}

                <div className="ventas-finalizar-modal__payment-summary">
                  <span>{composer.paymentMethod === 'efectivo' ? 'Cambio a entregar' : 'Referencia de pago'}</span>
                  <strong>
                    {composer.paymentMethod === 'efectivo'
                      ? composer.formatCurrency(composer.change)
                      : composer.referenciaPago.trim() ? 'Referencia registrada' : 'Referencia requerida'}
                  </strong>
                </div>
              </div>
              {splitEnabled ? <div className="ventas-finalizar-modal__split">
                <div className="ventas-finalizar-modal__split-body">
                  <p>Asigna cada línea del carrito a una persona. La venta se cobrará con el método elegido arriba.</p>
                  {(composer.cart || []).map((line) => <label key={line.cartKey}>
                    <span>{line.cantidad} × {line.nombre_item}</span>
                    <select value={splitAssignments[line.cartKey] || ''} onChange={(event) => setSplitAssignments((current) => ({ ...current, [line.cartKey]: event.target.value }))}>
                      <option value="">Sin asignar</option>
                      {Array.from({ length: splitPeople }, (_, index) => <option key={index + 1} value={index + 1}>Persona {index + 1}</option>)}
                    </select>
                  </label>)}
                  <button type="button" disabled={splitPeople >= 12} onClick={() => setSplitPeople((current) => current + 1)}>Agregar persona</button>
                </div>
              </div> : null}
            </section>
          ) : activeTab === 'pendiente' ? (
            <section className="ventas-finalizar-modal__section">
              <div className="ventas-finalizar-modal__section-heading">
                <span><i className="bi bi-clock-history" /></span>
                <div><strong>Pago pendiente</strong><small>El pedido quedara abierto hasta registrar su pago.</small></div>
              </div>
              <label className="ventas-create-modal__field">
                <span>Observacion pago</span>
                <input
                  type="text"
                  value={contact.observacion_pago}
                  placeholder="Pagara despues"
                  onChange={(event) => setContactField('observacion_pago', event.target.value)}
                />
              </label>
            </section>
          ) : null}

          <section className="ventas-finalizar-modal__section">
            <div className="ventas-finalizar-modal__section-heading">
              <span><i className="bi bi-person-vcard" /></span>
              <div><strong>Cliente</strong><small>Identifica a quien se asociara la operacion.</small></div>
            </div>
            <div className="ventas-finalizar-modal__grid">
              <AppSelect
                label="Cliente"
                value={composer.selectedClient}
                options={clienteOptions}
                onChange={handleClienteChange}
                placeholder="Selecciona cliente"
                searchable
                searchPlaceholder="Buscar cliente..."
                onSearchChange={setClientSearch}
                onOpen={() => {
                  setClientSearch('');
                }}
                emptyText={clientsLoading || clientsStatus === 'loading'
                  ? 'Buscando clientes...'
                  : clientsStatus === 'error'
                    ? 'No se pudieron cargar los clientes.'
                    : clientsStatus === 'cancelled'
                      ? 'Busqueda cancelada.'
                      : 'No se encontro ese cliente.'}
                createActionLabel={(query) => (query ? `Crear cliente "${query}"` : 'Crear cliente')}
                onCreateAction={clientsStatus === 'error' ? undefined : (query) => {
                  setQuickCreateSearch(query);
                  setQuickCreateOpen(true);
                }}
                className="app-select--compact app-select--warm ventas-finalizar-modal__field-wide"
                helperText={!clientSearch.trim()
                  ? 'Escribe un nombre, teléfono, DNI, RTN o ID para buscar un cliente.'
                  : clientesMeta.has_more
                    ? 'Se muestran los primeros 100 resultados. Refina la búsqueda.'
                    : ''}
              />
              {clientsStatus === 'error' ? (
                <div className="ventas-create-modal__error ventas-finalizar-modal__field-wide" role="alert">
                  <span>{clientsError || 'No se pudieron cargar los clientes.'}</span>{' '}
                  <button type="button" className="btn btn-link btn-sm p-0" onClick={() => {
                    void requestClientes(clientSearch, { force: true }).catch(() => null);
                  }}>
                    Reintentar
                  </button>
                </div>
              ) : null}

              <details
                className="ventas-finalizar-modal__optional ventas-finalizar-modal__field-wide"
                open={Boolean(contact.nombre_contacto || contact.telefono_contacto)}
              >
                <summary><i className="bi bi-plus-circle" /> Agregar datos de contacto</summary>
                <div className="ventas-finalizar-modal__optional-grid">
                  <label className="ventas-create-modal__field">
                    <span>Nombre contacto (opcional)</span>
                    <input
                      type="text"
                      value={contact.nombre_contacto}
                      data-testid="ventas-pendiente-nombre-contacto"
                      placeholder="Ej. Angel Perez"
                      onChange={(event) => setContactField('nombre_contacto', event.target.value)}
                    />
                  </label>

                  <label className="ventas-create-modal__field">
                    <span>Telefono (opcional)</span>
                    <input
                      type="text"
                      value={contact.telefono_contacto}
                      data-testid="ventas-contacto-telefono"
                      onChange={(event) => setContactField('telefono_contacto', event.target.value)}
                    />
                  </label>
                </div>
              </details>

              <div className="ventas-finalizar-modal__subsection-title ventas-finalizar-modal__field-wide">
                <i className="bi bi-diagram-3" />
                <div><strong>Canal y modalidad</strong><small>Define como se recibio y entregara el pedido.</small></div>
              </div>

              <div className="ventas-finalizar-modal__field-wide">
                <span className="ventas-finalizar-modal__field-label">Canal</span>
                <div className="ventas-finalizar-modal__choice-row" role="group" aria-label="Canal">
                  {canalOptions.map((option) => <button type="button" key={option.value}
                    aria-pressed={contact.canal === option.value}
                    onClick={() => setContactField('canal', option.value)}>{option.label}</button>)}
                </div>
              </div>
              <div className="ventas-finalizar-modal__field-wide">
                <span className="ventas-finalizar-modal__field-label">Modalidad</span>
                <div className="ventas-finalizar-modal__choice-row" role="group" aria-label="Modalidad">
                  {modalidadOptions.map((option) => <button type="button" key={option.value}
                    aria-pressed={contact.modalidad === option.value}
                    onClick={() => setContactField('modalidad', option.value)}>{option.label.replaceAll('_', ' ')}</button>)}
                </div>
              </div>

              {activeTab === 'pagar' && composer.canApplyDiscount ? (
                <details className="ventas-finalizar-modal__optional ventas-finalizar-modal__field-wide">
                  <summary><i className="bi bi-tag" aria-hidden="true" /> Descuento: {discountOptions.find((option) => option.value === String(composer.selectedDiscountId || ''))?.label || 'Sin descuento'}</summary>
                  <AppSelect label="Descuento" value={composer.selectedDiscountId} options={discountOptions}
                    onChange={composer.setSelectedDiscountId} className="app-select--compact app-select--warm" />
                </details>
              ) : null}

              <details
                className="ventas-finalizar-modal__optional ventas-finalizar-modal__field-wide"
                open={Boolean(contact.observacion_contexto)}
              >
                <summary><i className="bi bi-plus-circle" /> Agregar observacion</summary>
                <label className="ventas-create-modal__field">
                  <span>Observacion</span>
                  <input
                    type="text"
                    value={contact.observacion_contexto}
                    onChange={(event) => setContactField('observacion_contexto', event.target.value)}
                  />
                </label>
              </details>
            </div>
          </section>

          {activeTab === 'pendiente' && contact.modalidad === 'DELIVERY' ? (
            <section className="ventas-finalizar-modal__section">
              <div className="ventas-finalizar-modal__section-heading">
                <span><i className="bi bi-truck" /></span>
                <div><strong>Delivery</strong><small>Datos para coordinar la entrega.</small></div>
              </div>
              <div className="ventas-finalizar-modal__grid">
                <label className="ventas-create-modal__field">
                  <span>Nombre receptor (opcional)</span>
                  <input type="text" value={delivery.nombre_receptor} onChange={(event) => setDeliveryField('nombre_receptor', event.target.value)} />
                </label>
                <label className="ventas-create-modal__field">
                  <span>Telefono receptor (opcional)</span>
                  <input type="text" value={delivery.telefono_receptor} onChange={(event) => setDeliveryField('telefono_receptor', event.target.value)} />
                </label>
                <label className="ventas-create-modal__field ventas-finalizar-modal__field-wide">
                  <span>Direccion de entrega (opcional)</span>
                  <input type="text" value={delivery.direccion_entrega} onChange={(event) => setDeliveryField('direccion_entrega', event.target.value)} />
                </label>
                <label className="ventas-create-modal__field ventas-finalizar-modal__field-wide">
                  <span>Referencia de entrega (opcional)</span>
                  <input type="text" value={delivery.referencia_entrega} onChange={(event) => setDeliveryField('referencia_entrega', event.target.value)} />
                </label>
                <label className="ventas-create-modal__field">
                  <span>Costo envio (opcional)</span>
                  <input type="number" min="0" step="0.01" value={delivery.costo_envio} onChange={(event) => setDeliveryField('costo_envio', event.target.value)} />
                </label>
                <label className="ventas-create-modal__field">
                  <span>Observacion delivery</span>
                  <input type="text" value={delivery.observacion_delivery} onChange={(event) => setDeliveryField('observacion_delivery', event.target.value)} />
                </label>
              </div>
            </section>
          ) : null}



          {localError && !submitDialogError ? (
            <div className="ventas-create-modal__error">{localError}</div>
          ) : null}
            </div>

          <aside className="ventas-finalizar-modal__sale-summary" aria-live="polite">
            <div className="ventas-finalizar-modal__sale-summary-heading">
              <span><i className="bi bi-receipt" /></span>
              <div><strong>Resumen de la venta</strong><small>Importes actuales de la operacion.</small></div>
            </div>
            <div className="ventas-finalizar-modal__total ventas-finalizar-modal__totals-breakdown">
            {shouldShowExtrasBreakdown ? (
              <>
                <div>
                  <span>Base items</span>
                  <strong>{composer.formatCurrency(baseSubtotal)}</strong>
                </div>
                <div>
                  <span>Extras</span>
                  <strong>{composer.formatCurrency(extrasSubtotal)}</strong>
                </div>
              </>
            ) : null}
            <div>
              <span>Subtotal bruto</span>
              <strong>{composer.formatCurrency(composer.subtotal)}</strong>
            </div>
            {shouldShowDiscountBreakdown ? (
              <>
                <div>
                  <span>Descuentos por linea</span>
                  <strong>-{composer.formatCurrency(lineDiscountValue)}</strong>
                </div>
                <div>
                  <span>Descuento global</span>
                  <strong>-{composer.formatCurrency(globalDiscountValue)}</strong>
                </div>
                <div>
                  <span>Descuento total</span>
                  <strong>-{composer.formatCurrency(totalDiscountValue)}</strong>
                </div>
              </>
            ) : null}
            {activeTab === 'pendiente' && contact.modalidad === 'DELIVERY' && deliveryCost > 0 ? (
              <div>
                <span>Envio</span>
                <strong>{composer.formatCurrency(deliveryCost)}</strong>
              </div>
            ) : null}
            <div className="is-total">
              <span>Total a cobrar</span>
              <strong>{composer.formatCurrency(totalWithDelivery)}</strong>
            </div>
            <div>
              <span>Metodo de pago</span>
              <strong>{activeTab === 'pagar' ? paymentLabel : 'Pago pendiente'}</strong>
            </div>
            <div>
              <span>Monto recibido</span>
              <strong>{activeTab === 'pagar' && composer.paymentMethod === 'efectivo' ? composer.formatCurrency(Number(composer.cashReceived || 0)) : '—'}</strong>
            </div>
            <div>
              <span>Cambio</span>
              <strong>{activeTab === 'pagar' && composer.paymentMethod === 'efectivo' ? composer.formatCurrency(composer.change) : '—'}</strong>
            </div>
          </div>
            <div className={`ventas-finalizar-modal__status ${isReadyToSubmit && !pendingContextLoading ? 'is-ready' : 'is-pending'}`}>
              <i className={`bi ${isReadyToSubmit ? 'bi-check-circle-fill' : 'bi-info-circle-fill'}`} />
              <div>
                <strong>{activeTab === 'pendiente' && pendingContextLoading ? 'Validando caja y usuario' : isReadyToSubmit ? 'Listo para registrar la venta' : activeTab === 'pendiente' ? 'Pedido con pago pendiente' : 'Completa los datos requeridos'}</strong>
                <span>{activeTab === 'pendiente' && pendingContextLoading ? (pendingContextMessage || 'La confirmación se habilitará cuando el contexto esté listo.') : isReadyToSubmit ? 'Revisa los datos y confirma para completar.' : 'Verifica la informacion antes de continuar.'}</span>
              </div>
            </div>
          </aside>
          </div>
        </div>

        <footer className="ventas-modal-footer">
          <button type="button" className="btn btn-outline-secondary" onClick={handleModalClose} disabled={isSubmitting}>
            {inline ? 'Volver al catálogo' : 'Cancelar'}
          </button>
          {activeTab === 'cuenta' ? (
            <button type="button" className="btn btn-primary ventas-finalizar-inline__footer-confirm"
              data-testid="ventas-confirmar-cuenta" disabled={isSubmitting || !!accountPending || !composer.canContinue ||
                (accountChoice === 'new' ? !accountReference.trim() : !selectedAccount)}
              onClick={() => void onConfirmAccount?.(accountChoice === 'new'
                ? { operation: 'ABRIR', id_sucursal: composer.selectedSucursalId }
                : { operation: 'AGREGAR', id_sucursal: composer.selectedSucursalId, account: selectedAccount }, accountReference.trim())}>
              {accountBusy ? 'Guardando…' : 'Confirmar consumo'}
            </button>
          ) : activeTab === 'pagar' ? (
            <button type="button" className="btn btn-primary ventas-finalizar-inline__footer-confirm" data-testid="ventas-confirmar-pago" onClick={handlePaidSubmit} disabled={!composer.canSubmit || !splitReady || isSubmitting}>
              {paidSubmitting || saving ? 'Guardando...' : 'Confirmar pago y enviar pedido'}
            </button>
          ) : (
            <button type="button" className="btn btn-primary ventas-finalizar-inline__footer-confirm" data-testid="ventas-crear-pedido-pendiente" onClick={handlePendingSubmit} disabled={isSubmitting || pendingContextLoading}>
              {pendingContextLoading ? 'Validando caja y usuario...' : pendingSubmitting || saving ? 'Creando...' : 'Crear pedido pendiente'}
            </button>
          )}
        </footer>
        {inline && checkoutActionHost ? createPortal(
          <button type="button" className="btn btn-primary ventas-cart-checkout-action__button"
            data-testid={activeTab === 'cuenta' ? 'ventas-confirmar-cuenta-carrito' : undefined}
            onClick={activeTab === 'cuenta' ? () => void onConfirmAccount?.(accountChoice === 'new'
              ? { operation: 'ABRIR', id_sucursal: composer.selectedSucursalId }
              : { operation: 'AGREGAR', id_sucursal: composer.selectedSucursalId, account: selectedAccount }, accountReference.trim())
              : activeTab === 'pagar' ? handlePaidSubmit : handlePendingSubmit}
            disabled={activeTab === 'cuenta' ? isSubmitting || !!accountPending || !composer.canContinue ||
              (accountChoice === 'new' ? !accountReference.trim() : !selectedAccount)
              : activeTab === 'pagar' ? !composer.canSubmit || isSubmitting : isSubmitting || pendingContextLoading}>
            {activeTab === 'cuenta' ? (accountBusy ? 'Guardando…' : 'Confirmar consumo')
              : activeTab === 'pagar' ? (paidSubmitting || saving ? 'Guardando…' : 'Confirmar pago')
                : (pendingSubmitting || saving ? 'Creando…' : 'Crear pedido pendiente')}
          </button>, checkoutActionHost
        ) : null}
      </section>
      <ClienteQuickCreateModal
        open={quickCreateOpen}
        initialSearch={quickCreateSearch}
        idSucursal={composer.selectedSucursalId}
        onClose={() => setQuickCreateOpen(false)}
        onCreated={handleClienteCreated}
      />
      {phoneSaveDialog.open ? (
        <div className="ventas-finalizar-error-backdrop" role="presentation">
          <section
            className="ventas-modal-card ventas-finalizar-error-modal ventas-finalizar-phone-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ventas-finalizar-phone-title"
          >
            <div className="ventas-finalizar-error-modal__icon" aria-hidden="true">
              <i className="bi bi-telephone-plus" />
            </div>
            <div className="ventas-finalizar-error-modal__copy">
              <h5 id="ventas-finalizar-phone-title">Guardar telefono del cliente</h5>
              <p>
                {selectedClienteLabel || 'Este cliente'} no tiene telefono registrado.
                ¿Deseas guardar {phoneSaveDialog.telefono} antes de continuar?
              </p>
              {phoneSaveDialog.error ? (
                <p className="ventas-finalizar-error-modal__detail">
                  {phoneSaveDialog.error}
                </p>
              ) : null}
            </div>
            <div className="ventas-modal-footer ventas-finalizar-phone-modal__actions">
              <button type="button" className="btn btn-outline-secondary" onClick={handlePhoneSaveCancel} disabled={phoneSaveDialog.saving}>
                Cancelar
              </button>
              <button type="button" className="btn btn-outline-primary" onClick={handlePhoneSaveSkip} disabled={phoneSaveDialog.saving}>
                Continuar sin guardar
              </button>
              <button type="button" className="btn btn-primary" onClick={handlePhoneSaveConfirm} disabled={phoneSaveDialog.saving}>
                {phoneSaveDialog.saving ? 'Guardando...' : 'Guardar y continuar'}
              </button>
            </div>
          </section>
        </div>
      ) : null}
      {phoneSaveSuccessDialog.open ? (
        <div className="ventas-finalizar-error-backdrop" role="presentation">
          <section
            className="ventas-modal-card ventas-finalizar-error-modal ventas-finalizar-phone-success-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ventas-finalizar-phone-success-title"
          >
            <div className="ventas-finalizar-error-modal__icon ventas-finalizar-phone-success-modal__icon" aria-hidden="true">
              <i className="bi bi-check2-circle" />
            </div>
            <div className="ventas-finalizar-error-modal__copy">
              <h5 id="ventas-finalizar-phone-success-title">Telefono guardado</h5>
              <p>
                El telefono {phoneSaveSuccessDialog.telefono} se guardo correctamente para {selectedClienteLabel || 'el cliente'}.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary ventas-finalizar-phone-success-modal__button"
              onClick={handlePhoneSaveSuccessContinue}
              autoFocus
            >
              Continuar
            </button>
          </section>
        </div>
      ) : null}
      {submitDialogError ? (
        <div className="ventas-finalizar-error-backdrop" role="presentation">
          <section
            className="ventas-modal-card ventas-finalizar-error-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="ventas-finalizar-error-title"
          >
            <div className="ventas-finalizar-error-modal__icon" aria-hidden="true">
              <i className="bi bi-exclamation-triangle" />
            </div>
            <div className="ventas-finalizar-error-modal__copy">
              <h5 id="ventas-finalizar-error-title">No se pudo completar</h5>
              <p>{submitDialogError}</p>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => setSubmitDialogError('')} autoFocus>
              Entendido
            </button>
          </section>
        </div>
      ) : null}
    </div>
  );
}
