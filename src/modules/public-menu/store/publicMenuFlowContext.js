import { createContext, useContext } from 'react';

export const PublicMenuFlowContext = createContext(null);

export const usePublicMenuFlowStore = () => {
  const context = useContext(PublicMenuFlowContext);
  if (!context) throw new Error('usePublicMenuFlowStore debe usarse dentro de PublicMenuFlowProvider');
  return context;
};
