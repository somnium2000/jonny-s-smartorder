const positiveId = (value) => {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

export const resolveActivePaymentSessionId = (sesionCaja, { idSucursal, idUsuario } = {}) => {
  const idSesion = positiveId(sesionCaja?.id_sesion_caja);
  if (!idSesion) return null;
  const idSucursalSesion = positiveId(sesionCaja?.id_sucursal);
  if (idSucursal && idSucursalSesion && idSucursalSesion !== idSucursal) return null;
  const estado = String(sesionCaja?.estado_codigo || 'ABIERTA').trim().toUpperCase();
  if (estado !== 'ABIERTA') return null;
  const idResponsable = positiveId(sesionCaja?.id_usuario_responsable);
  const rolParticipacion = String(sesionCaja?.rol_participacion || sesionCaja?.rol_codigo || '').trim();
  if (idResponsable && idUsuario && idResponsable !== idUsuario && !rolParticipacion) return null;
  return idSesion;
};
