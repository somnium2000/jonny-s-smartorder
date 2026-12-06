import { useCallback, useEffect, useState } from "react";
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
  const [cajaMenuLocationKey, setCajaMenuLocationKey] = useState(null);

  const isPantallaCocina = (Array.isArray(user?.roles) ? user.roles : [])
    .some((role) => SCREEN_MODE_ROLES.has(normalizeRoleName(role)));
  const isPantallaCocinaRoute = isPantallaCocina && location.pathname.startsWith("/dashboard/cocina");
  const isCajaRoute = location.pathname.startsWith("/dashboard/ventas")
    && new URLSearchParams(location.search).get("tab") === "caja";
  const isCajaMenuOpen = isCajaRoute && cajaMenuLocationKey === location.key;

  useEffect(() => {
    if (!isCajaMenuOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setCajaMenuLocationKey(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isCajaMenuOpen]);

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
              onClick={() => setCajaMenuLocationKey(null)}
            />
          ) : null}
          <Sidebar
            isCollapsed={isCajaRoute ? false : isSidebarCollapsed}
            toggleSidebar={isCajaRoute ? () => setCajaMenuLocationKey(null) : toggleSidebar}
            isCajaMenu={isCajaRoute}
          />

          <div className="main-content">
            <Navbar
              showMainMenuButton={isCajaRoute}
              isMainMenuOpen={isCajaMenuOpen}
              onOpenMainMenu={() => setCajaMenuLocationKey(location.key)}
            />
            <Outlet />
          </div>

          <BottomNav />
        </div>
      )}
    </PermisosProvider>
  );
};

export default DashboardLayout;
