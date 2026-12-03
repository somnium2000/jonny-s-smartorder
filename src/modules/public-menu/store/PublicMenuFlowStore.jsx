import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../../hooks/useAuth';
import StateBlock from '../components/feedback/StateBlock';
import { GUEST_IDENTITY, ISOLATED_IDENTITY, resolvePublicMenuIdentity } from '../utils/publicMenuStorage';
import { createPublicMenuFlowSession } from './publicMenuFlowSession';
import { PublicMenuFlowContext } from './publicMenuFlowContext';

const PublicMenuSessionProvider = ({ children, identity, isPreviewAdmin }) => {
  const [session] = useState(() => createPublicMenuFlowSession({ identity, isPreview: isPreviewAdmin }));
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  useLayoutEffect(() => session.connect(), [session]);
  const value = useMemo(() => ({
    state,
    actions: session.actions,
    canTrackOrders: Boolean(identity.accountKey),
    isPreviewAdmin
  }), [identity.accountKey, isPreviewAdmin, session, state]);
  return <PublicMenuFlowContext.Provider value={value}>{children}</PublicMenuFlowContext.Provider>;
};

export const PublicMenuFlowProvider = ({ children }) => {
  const location = useLocation();
  const { user, loading } = useAuth();
  const previewRequested = new URLSearchParams(location.search).get('preview_admin') === '1';
  const [hasEnteredPreview, setHasEnteredPreview] = useState(previewRequested);
  if (previewRequested && !hasEnteredPreview) setHasEnteredPreview(true);
  const isPreviewAdmin = previewRequested || hasEnteredPreview;

  const customerId = Number(user?.id_cliente || 0);
  const sessionId = String(user?.sid || '');
  const isCustomer = String(user?.tipo_usuario || '').trim().toUpperCase() === 'CLIENTE' &&
    Number.isSafeInteger(customerId) && customerId > 0 && Boolean(sessionId);
  const [resolved, setResolved] = useState(null);

  useEffect(() => {
    if (isPreviewAdmin || loading || !isCustomer) return undefined;
    let current = true;
    void resolvePublicMenuIdentity(customerId, sessionId).then((identity) => {
      if (current) setResolved({ customerId, sessionId, identity });
    });
    return () => { current = false; };
  }, [customerId, isCustomer, isPreviewAdmin, loading, sessionId]);

  const resolvedIdentity = resolved?.customerId === customerId && resolved?.sessionId === sessionId
    ? resolved.identity
    : null;
  if (!isPreviewAdmin && (loading || (isCustomer && !resolvedIdentity))) {
    return <StateBlock variant="loading" title="Preparando tu menú" />;
  }

  const identity = isPreviewAdmin || (user && !isCustomer)
    ? ISOLATED_IDENTITY
    : isCustomer ? resolvedIdentity : GUEST_IDENTITY;
  const providerKey = isPreviewAdmin ? 'preview' : identity.draftOwner || ('isolated:' + sessionId);
  return (
    <PublicMenuSessionProvider key={providerKey} identity={identity} isPreviewAdmin={isPreviewAdmin}>
      {children}
    </PublicMenuSessionProvider>
  );
};

