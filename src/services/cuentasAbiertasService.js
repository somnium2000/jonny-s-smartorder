import { apiFetch } from './api';

const STORAGE_KEY = 'ventas.cuentasAbiertas.operacionPendiente.v1';
const route = '/ventas/cuentas-abiertas';
const query = (params) => new URLSearchParams(Object.entries(params)
  .filter(([, value]) => value !== null && value !== undefined && value !== '')
  .map(([key, value]) => [key, String(value)])).toString();

const read = () => {
  try {
    const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
    return value?.key && value?.operation && value?.payload ? value : null;
  } catch { return null; }
};
const write = (value) => window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
const clear = (key) => {
  if (read()?.key === key) window.localStorage.removeItem(STORAGE_KEY);
};
const uncertain = () => Object.assign(new Error('El resultado aún no está confirmado. Recupera esta operación con la misma clave.'), {
  code: 'RETRY_SAME_KEY'
});
const endpoint = (operation, idCuenta) => operation === 'ABRIR'
  ? route
  : `${route}/${Number(idCuenta)}/${operation === 'AGREGAR' ? 'consumos' : 'cobrar'}`;
const success = (record, response) => {
  const field = record.operation === 'COBRAR' ? 'id_factura' : 'id_pedido';
  if (response?.code === 'RETRY_SAME_KEY' || !Number(response?.[field])) throw uncertain();
  clear(record.key);
  return response;
};
const post = (record) => apiFetch(endpoint(record.operation, record.idCuenta), 'POST', record.payload, {
  headers: { 'Idempotency-Key': record.key }, timeoutMs: 90000
});

const run = async ({ operation, idCuenta = null, idUsuario, payload }) => {
  if (read()) throw Object.assign(new Error('Hay una operación de cuenta pendiente. Recupérala antes de continuar.'), {
    code: 'CUENTA_OPERACION_PENDIENTE'
  });
  const record = {
    operation,
    idCuenta: idCuenta ? Number(idCuenta) : null,
    idUsuario: Number(idUsuario),
    idSucursal: Number(payload.id_sucursal),
    idSesionCaja: Number(payload.id_sesion_caja),
    version: payload.version ?? null,
    key: crypto.randomUUID(),
    payload: JSON.parse(JSON.stringify(payload)),
    createdAt: Date.now()
  };
  write(record);
  try { return success(record, await post(record)); }
  catch (error) {
    if (Number(error?.status) >= 400 && Number(error.status) < 500 && error.code !== 'REQUEST_TIMEOUT') {
      clear(record.key);
    }
    throw error;
  }
};

const recover = async ({ idUsuario, idSucursal }) => {
  const record = read();
  if (!record) return null;
  if (Number(record.idUsuario) !== Number(idUsuario) || Number(record.idSucursal) !== Number(idSucursal)) {
    throw Object.assign(new Error('Esta operación pertenece a otro usuario o sucursal.'), { code: 'CUENTA_CONTEXTO_DISTINTO' });
  }
  const params = query({
    operation: record.operation,
    id_cuenta_abierta: record.idCuenta,
    id_sucursal: record.idSucursal,
    id_sesion_caja: record.idSesionCaja
  });
  const config = { headers: { 'Idempotency-Key': record.key }, timeoutMs: 20000, noCache: true };
  const result = await apiFetch(`${route}/idempotency-result?${params}`, 'GET', null, config);
  if (result?.code !== 'RETRY_SAME_KEY') return success(record, result);
  try { return success(record, await post(record)); }
  catch (error) {
    if (Number(error?.status) >= 400 && Number(error.status) < 500 && error.code !== 'REQUEST_TIMEOUT') {
      clear(record.key);
    }
    throw error;
  }
};

export default {
  list: (params) => apiFetch(`${route}?${query(params)}`, 'GET'),
  detail: (id) => apiFetch(`${route}/${Number(id)}`, 'GET'),
  precuenta: (id) => apiFetch(`${route}/${Number(id)}/precuenta`, 'GET'),
  paymentMethods: (idSucursal) => apiFetch(`${route}/metodos-pago?${query({ id_sucursal: idSucursal })}`, 'GET'),
  open: ({ idUsuario, payload }) => run({ operation: 'ABRIR', idUsuario, payload }),
  add: ({ idCuenta, idUsuario, payload }) => run({ operation: 'AGREGAR', idCuenta, idUsuario, payload }),
  charge: ({ idCuenta, idUsuario, payload }) => run({ operation: 'COBRAR', idCuenta, idUsuario, payload }),
  pending: read,
  recover
};
