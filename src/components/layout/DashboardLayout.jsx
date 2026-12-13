import { useCallback, useEffect, useRef, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import Sidebar from "./Sidebar";
import Navbar from "./Navbar";
import BottomNav from "./BottomNav";
import "../../assets/styles/main.scss";
import { PermisosProvider } from "../../context/PermisosContext";
import { useAuth } from "../../hooks/useAuth";
import { normalizeRoleName } from "../../utils/permissions";
import "./inactivity-timeout-modal.css";

const SIDEBAR_STORAGE_KEY = "ui.sidebarCollapsed";
const SCREEN_MODE_ROLES = new Set(["P_COCINA", "PANTALLA_COCINA", "PANTALLA_DE_COCINA"]);

const readStoredSidebarState = () => {
  if (typeof window === "undefined") return false;

  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
};

const DashboardLayout = () => {
  const location = useLocation();
  const { user } = useAuth();
  const [isSidebarCollapsed, setSidebarCollapsed] = useState(() => readStoredSidebarState());
  const [pedidosSection, setPedidosSection] = useState(() =>
    typeof window === 'undefined' ? 'pedidos' : window.sessionStorage.getItem('ventas.pedidos.section') || 'pedidos');
  const [cajaMenuLocationKey, setCajaMenuLocationKey] = useState(null);
  const cajaMenuRef = useRef(null);
  const cajaMenuTriggerRef = useRef(null);
  const cajaMenuPreviousFocusRef = useRef(null);

  const isPantallaCocina = (Array.isArray(user?.roles) ? user.roles : [])
    .some((role) => SCREEN_MODE_ROLES.has(normalizeRoleName(role)));
  const isPantallaCocinaRoute = isPantallaCocina && location.pathname.startsWith("/dashboard/cocina");
  const ventasTab = new URLSearchParams(location.search).get("tab");
  const isCajaRoute = location.pathname.startsWith("/dashboard/ventas")
    && (ventasTab === 'caja' || (ventasTab === 'pedidos' && pedidosSection === 'cuentas'));
  const isCajaMenuOpen = isCajaRoute && cajaMenuLocationKey === location.key;

  useEffect(() => {
    const onSectionChange = (event) => setPedidosSection(event.detail);
    window.addEventListener('ventas:pedidos-section', onSectionChange);
    return () => window.removeEventListener('ventas:pedidos-section', onSectionChange);
  }, []);

  const closeCajaMenu = useCallback(() => {
    setCajaMenuLocationKey(null);
    window.requestAnimationFrame(() => {
      const previous = cajaMenuPreviousFocusRef.current;
      const target = previous?.isConnected && !previous.closest('[inert]')
        ? previous
        : cajaMenuTriggerRef.current;
      target?.focus();
    });
  }, []);

  const beforeCajaMenuNavigate = useCallback((href) => {
    const event = new CustomEvent('caja:before-menu-navigation', {
      cancelable: true,
      detail: { href }
    });
    return window.dispatchEvent(event);
  }, []);

  useEffect(() => {
    if (!isCajaMenuOpen) return undefined;
    const menu = cajaMenuRef.current;
    const getFocusables = () => Array.from(menu?.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
    ) || []).filter((element) => element.getClientRects().length > 0);
    getFocusables()[0]?.focus();

    const containFocus = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCajaMenu();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = getFocusables();
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!menu?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', containFocus);
    return () => document.removeEventListener('keydown', containFocus);
  }, [closeCajaMenu, isCajaMenuOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(isSidebarCollapsed));
    } catch {
      // Keep working even if storage is unavailable.
    }
  }, [isSidebarCollapsed]);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => !prev);
  }, []);

  return (
    <PermisosProvider>
      {isPantallaCocinaRoute ? (
        <div className="dashboard-shell dashboard-shell--tv-mode">
          <div className="main-content">
            <Outlet />
          </div>
        </div>
      ) : (
        <div className={`dashboard-shell ${isCajaRoute ? `dashboard-shell--caja ${isCajaMenuOpen ? "caja-menu-open" : ""}` : isSidebarCollapsed ? "shell--collapsed" : ""}`}>
          {isCajaRoute && isCajaMenuOpen ? (
            <button
              type="button"
              className="dashboard-caja-menu-backdrop"
              aria-label="Cerrar menú principal"
              tabIndex={-1}
              onClick={closeCajaMenu}
            />
          ) : null}
          <Sidebar
            isCollapsed={isCajaRoute ? false : isSidebarCollapsed}
            toggleSidebar={isCajaRoute ? closeCajaMenu : toggleSidebar}
            isCajaMenu={isCajaRoute}
            isCajaMenuOpen={isCajaMenuOpen}
            menuRef={cajaMenuRef}
            onBeforeNavigate={isCajaRoute ? beforeCajaMenuNavigate : undefined}
          />

          <div className="main-content" inert={isCajaMenuOpen ? true : undefined}>
            <Navbar
              showMainMenuButton={isCajaRoute}
              isMainMenuOpen={isCajaMenuOpen}
              mainMenuButtonRef={cajaMenuTriggerRef}
              onOpenMainMenu={() => {
                cajaMenuPreviousFocusRef.current = document.activeElement;
                setCajaMenuLocationKey(location.key);
              }}
            />
            <Outlet />
          </div>

          <div inert={isCajaMenuOpen ? true : undefined} className="dashboard-bottom-nav-wrap">
            <BottomNav />
          </div>
        </div>
      )}
    </PermisosProvider>
  );
};

export default DashboardLayout;
