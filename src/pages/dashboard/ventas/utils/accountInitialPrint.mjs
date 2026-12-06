const memoryClaims = new Set();

// Claim before opening QZ/browser or queueing the agent. A recovered response for the
// same committed order/invoice must not dispatch another automatic print.
export const claimAccountInitialPrint = ({ type, id, storage = globalThis.localStorage }) => {
  if (!['pedido', 'factura'].includes(type) || !Number.isInteger(Number(id)) || Number(id) <= 0) return false;
  const key = `ventas.cuentasAbiertas.initialPrint.v1:${type}:${Number(id)}`;
  if (memoryClaims.has(key)) return false;
  try {
    if (storage?.getItem(key)) return false;
    storage?.setItem(key, String(Date.now()));
  } catch {
    // Browser storage can be disabled; the current tab still deduplicates recovery.
  }
  memoryClaims.add(key);
  return true;
};
