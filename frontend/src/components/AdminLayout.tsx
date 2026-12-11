import { useEffect, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import logo from "../assets/logo-topo.webp";
import { clearSession, getSession } from "../lib/auth";
import { api } from "../lib/api";
import { ErrorBoundary } from "./ErrorBoundary";

export function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const session = getSession();
  const [pauseAlertCount, setPauseAlertCount] = useState(0);
  const [pendingShipmentCount, setPendingShipmentCount] = useState(0);

  useEffect(() => {
    document.title = "Cinzel e a Gema Admin";
  }, []);

  // Contagem do alerta "pausar anúncio no ML" (feat/exportar-mercado-livre) —
  // só no menu, sem polling: um refresh da página já é o suficiente para
  // este aviso, que não é tão urgente quanto um pedido novo.
  useEffect(() => {
    api
      .getMlPauseAlerts()
      .then((res) => setPauseAlertCount(res.items.length))
      .catch(() => setPauseAlertCount(0));
  }, [location.pathname]);

  // Contagem de pedidos pagos sem envio (feat/admin-pedidos-lista) — mesmo
  // padrão acima (sem polling, só ao trocar de página).
  useEffect(() => {
    api
      .getPendingShipmentCount()
      .then((res) => setPendingShipmentCount(res.count))
      .catch(() => setPendingShipmentCount(0));
  }, [location.pathname]);

  function handleLogout() {
    clearSession();
    navigate("/admin");
  }

  const isProductsSection = location.pathname.startsWith("/admin/produtos");
  const isCatalogSection = location.pathname.startsWith("/admin/catalogo");
  const isMercadoLivreSection = location.pathname.startsWith("/admin/mercado-livre");
  const isOrdersSection = location.pathname.startsWith("/admin/pedidos");
  const isShippingSection = location.pathname.startsWith("/admin/frete");
  const isUsersSection = location.pathname.startsWith("/admin/usuarios");

  return (
    <div className="flex min-h-screen bg-[#F8FAFC]">
      <aside className="flex w-64 flex-shrink-0 flex-col bg-[#00020C] text-white">
        <div className="border-b border-white/10 px-2 py-5">
          <img src={logo} alt="Cinzel e a Gema" className="w-full object-contain" />
          <div className="mt-2 text-xs font-medium text-white/60">Admin</div>
        </div>
        <nav className="mt-2 flex flex-col gap-1 px-3">
          <Link
            to="/admin/produtos"
            className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
              isProductsSection ? "bg-white/15 text-white" : "text-white/80 hover:bg-white/10 hover:text-white"
            }`}
          >
            Produtos
          </Link>
          <Link
            to="/admin/catalogo"
            className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
              isCatalogSection ? "bg-white/15 text-white" : "text-white/80 hover:bg-white/10 hover:text-white"
            }`}
          >
            Catálogo PDF
          </Link>
          <Link
            to="/admin/mercado-livre"
            className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition ${
              isMercadoLivreSection ? "bg-white/15 text-white" : "text-white/80 hover:bg-white/10 hover:text-white"
            }`}
          >
            Mercado Livre
            {pauseAlertCount > 0 && (
              <span className="rounded-full bg-[#F59E0B] px-2 py-0.5 text-xs font-semibold text-[#010B1A]">{pauseAlertCount}</span>
            )}
          </Link>
          <Link
            to="/admin/pedidos"
            className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition ${
              isOrdersSection ? "bg-white/15 text-white" : "text-white/80 hover:bg-white/10 hover:text-white"
            }`}
          >
            Pedidos
            {pendingShipmentCount > 0 && (
              <span className="rounded-full bg-[#F59E0B] px-2 py-0.5 text-xs font-semibold text-[#010B1A]">{pendingShipmentCount}</span>
            )}
          </Link>
          <Link
            to="/admin/frete"
            className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
              isShippingSection ? "bg-white/15 text-white" : "text-white/80 hover:bg-white/10 hover:text-white"
            }`}
          >
            Frete
          </Link>
          <Link
            to="/admin/usuarios"
            className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
              isUsersSection ? "bg-white/15 text-white" : "text-white/80 hover:bg-white/10 hover:text-white"
            }`}
          >
            Usuários
          </Link>
        </nav>
      </aside>

      <div className="flex flex-1 flex-col">
        <header className="border-b border-[#E2E8F0] bg-white">
          <div className="flex items-center justify-end gap-4 px-6 py-3 text-sm text-[#64748B]">
            <span>{session?.admin.username}</span>
            <button
              onClick={handleLogout}
              className="rounded-lg border border-[#E2E8F0] px-3 py-1 transition hover:bg-[#F8FAFC]"
            >
              Sair
            </button>
          </div>
        </header>
        <main className="flex-1 px-6 py-6">
          <ErrorBoundary resetKey={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
