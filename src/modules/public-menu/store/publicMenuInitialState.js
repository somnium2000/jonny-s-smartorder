// Factory to keep state reset logic centralized and predictable.
export const createPublicMenuInitialState = () => ({
  selectedBranch: null,
  orderType: null,
  dineInTable: '',
  pickupPaymentMethod: '',
  selectedMenu: null,
  cartRevision: 0,
  cartItems: [],
  omittedNotes: false,
  ui: {
    toasts: [],
    confirm: {
      isOpen: false,
      title: '',
      message: '',
      confirmLabel: 'Confirmar'
    }
  }
});

