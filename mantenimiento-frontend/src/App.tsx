import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from '@/contexts/AuthContext';
import { ConfirmProvider, ToastProvider } from '@/components/ui';
import { MainLayout } from '@/components/layout';
import { Login, ProtectedRoute } from '@/components/auth';
import { Dashboard } from '@/pages/Dashboard';
import { ReportesPage } from '@/pages/Reportes';
import { OrdenesPage } from '@/pages/Ordenes';
import { VehiculosPage } from '@/pages/Vehiculos';
import { VehiculoDetallePage } from '@/pages/VehiculoDetalle';
import { RefaccionesPage } from '@/pages/Refacciones';
import { InventarioPage } from '@/pages/Inventario';
import { MaterialesUnificadoPage } from '@/pages/MaterialesUnificado';
import { ZonaTransicionPage } from '@/pages/ZonaTransicion';
import { ArchivoPage } from '@/pages/Archivo';
import { AprobacionesPage } from '@/pages/Aprobaciones';
import { PagosPage } from '@/pages/Pagos';
import { OrdenesCompraPage } from '@/pages/OrdenesCompra';
import { UsuariosPage } from '@/pages/Usuarios';
import { ConfiguracionPage } from '@/pages/Configuracion';
import { NotificacionesPage } from '@/pages/Notificaciones';
import { PerfilPage } from '@/pages/Perfil';
import { AccessDenied } from '@/pages/AccessDenied';
import { NotFound } from '@/pages/NotFound';
import { GestionVehiculosPrefijosPage } from '@/pages/GestionVehiculosPrefijos';
import { GestionAsignacionLideresPage } from '@/pages/GestionAsignacionLideres';
import { FallasImagenPage } from '@/pages/FallasImagen';
import { ReportarReparacionPage } from '@/pages/ReportarReparacion';
import { EmpresasProveedorasPage } from '@/pages/EmpresasProveedoras';
import { PresupuestoEmpresasPage } from '@/pages/PresupuestoEmpresas';
import { FormatoEntregaPage } from '@/pages/FormatoEntrega';
import { EquiposElectricosPage } from '@/pages/EquiposElectricos';
import { CatalogoFallasPage } from '@/pages/CatalogoFallas';
import { PolizasPage } from '@/pages/Polizas';
import { MisPendientesPage } from '@/pages/MisPendientes';

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <ToastProvider>
        <ConfirmProvider>
        <Routes>
          {/* Rutas publicas */}
          <Route path="/login" element={<Login />} />

          {/* Orden de trabajo imprimible del flujo de equipos eléctricos, formato VES-FMT-12 del proveedor (sin menú) */}
          <Route
            path="/formato-entrega/:id"
            element={
              <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Lider', 'Tecnico']}>
                <FormatoEntregaPage />
              </ProtectedRoute>
            }
          />

          {/* Rutas protegidas */}
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <MainLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route path="dashboard" element={<Dashboard />} />

            {/* Vehiculos */}
            <Route
              path="vehiculos"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Lider']}>
                  <VehiculosPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="vehiculos/:id"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Lider']}>
                  <VehiculoDetallePage />
                </ProtectedRoute>
              }
            />

            {/* Reportes de Falla */}
            <Route
              path="reportes"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Tecnico', 'Lider', 'Operador']}>
                  <ReportesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="reportes/:id"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Tecnico', 'Lider', 'Operador']}>
                  <ReportesPage />
                </ProtectedRoute>
              }
            />

            {/* Ordenes de Trabajo */}
            <Route
              path="ordenes"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Tecnico', 'Lider', 'Operador']}>
                  <OrdenesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="ordenes/:id"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Tecnico', 'Lider', 'Operador']}>
                  <OrdenesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="mis-ordenes"
              element={
                <ProtectedRoute allowedRoles={['Tecnico']}>
                  <OrdenesPage />
                </ProtectedRoute>
              }
            />

            {/* Refacciones */}
            <Route
              path="refacciones"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor']}>
                  <RefaccionesPage />
                </ProtectedRoute>
              }
            />

            {/* Zona de Transición: capacidad, filas de espera y traslados (flujo de 7 etapas) */}
            <Route
              path="recepcion"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Tecnico', 'Lider', 'Operador']}>
                  <ZonaTransicionPage />
                </ProtectedRoute>
              }
            />

            {/* Aprobaciones */}
            <Route
              path="aprobaciones"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Lider']}>
                  <AprobacionesPage />
                </ProtectedRoute>
              }
            />

            {/* La entrega con doble firma se reemplazó por la VALIDACIÓN del flujo (Líder o Gerente) */}
            <Route path="entregas" element={<Navigate to="/aprobaciones" replace />} />

            {/* Inventario de consumibles */}
            <Route
              path="inventario"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor']}>
                  <InventarioPage soloConsumibles />
                </ProtectedRoute>
              }
            />
            <Route
              path="refacciones-stock"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor']}>
                  <InventarioPage modoRefacciones />
                </ProtectedRoute>
              }
            />

            {/* Materiales Unificado (refacciones + consumibles) */}
            <Route
              path="materiales"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Tecnico']}>
                  <MaterialesUnificadoPage />
                </ProtectedRoute>
              }
            />

            {/* Archivo de planos/documentos */}
            <Route
              path="archivo"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Tecnico']}>
                  <ArchivoPage />
                </ProtectedRoute>
              }
            />

            {/* Pagos */}
            <Route
              path="pagos"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor']}>
                  <PagosPage />
                </ProtectedRoute>
              }
            />

            {/* Ordenes de Compra */}
            <Route
              path="ordenes-compra"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor']}>
                  <OrdenesCompraPage />
                </ProtectedRoute>
              }
            />
            {/* Enlace "Orden Compra: OC-..." de Control de pagos: abre el detalle (antes llevaba a "no encontrado") */}
            <Route
              path="ordenes-compra/:id"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor']}>
                  <OrdenesCompraPage />
                </ProtectedRoute>
              }
            />

            {/* Usuarios */}
            <Route
              path="usuarios"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador']}>
                  <UsuariosPage />
                </ProtectedRoute>
              }
            />

            {/* Empresas proveedoras (PDF 06-nov, CFG-07): administración desde Configuración; el Gerente de
                Mantenimiento (Supervisor) desde el menú */}
            <Route
              path="empresas-proveedoras"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor']}>
                  <EmpresasProveedorasPage />
                </ProtectedRoute>
              }
            />

            {/* Equipos eléctricos (flujo de montacargas, tuggers y traspaletas): todos los roles; el Operador solo consulta */}
            <Route
              path="equipos-electricos"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Lider', 'Tecnico', 'Operador']}>
                  <EquiposElectricosPage />
                </ProtectedRoute>
              }
            />

            {/* Pólizas y saldo por área (EQE-30): Administrador; el Encargado del taller (técnico) solo consulta */}
            <Route
              path="polizas"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Tecnico']}>
                  <PolizasPage />
                </ProtectedRoute>
              }
            />

            {/* Mis pendientes del flujo eléctrico (EQE-31); el Operador no tiene pendientes */}
            <Route
              path="mis-pendientes"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Lider', 'Tecnico']}>
                  <MisPendientesPage />
                </ProtectedRoute>
              }
            />

            {/* Presupuesto de Empresas (Reporte 6, PRS-01): Administrador y Gerente de Mantenimiento */}
            <Route
              path="presupuesto-empresas"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor']}>
                  <PresupuestoEmpresasPage />
                </ProtectedRoute>
              }
            />

            {/* Configuracion */}
            <Route
              path="configuracion"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador']}>
                  <ConfiguracionPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="configuracion/:seccion"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador']}>
                  <ConfiguracionPage />
                </ProtectedRoute>
              }
            />

            {/* Gestion de Prefijos */}
            <Route
              path="gestion-prefijos"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador']}>
                  <GestionVehiculosPrefijosPage />
                </ProtectedRoute>
              }
            />

            {/* Configuración de Fallas por Imagen */}
            <Route
              path="fallas-imagen"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador']}>
                  <FallasImagenPage />
                </ProtectedRoute>
              }
            />

            {/* Catálogo de fallas de los equipos eléctricos (tipos de reporte, categorías, componentes, tipos de falla y «Otro») */}
            <Route
              path="catalogo-fallas"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador']}>
                  <CatalogoFallasPage />
                </ProtectedRoute>
              }
            />

            {/* Reportar Falla / Reparacion con costos (Fase 1) */}
            <Route
              path="reportar-reparacion"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador', 'Supervisor', 'Tecnico', 'Lider']}>
                  <ReportarReparacionPage />
                </ProtectedRoute>
              }
            />

            {/* Gestion de Asignacion de Lideres */}
            <Route
              path="asignacion-lideres"
              element={
                <ProtectedRoute allowedRoles={['SuperUsuario', 'Administrador']}>
                  <GestionAsignacionLideresPage />
                </ProtectedRoute>
              }
            />

            {/* Notificaciones */}
            <Route path="notificaciones" element={<NotificacionesPage />} />

            {/* Perfil */}
            <Route path="perfil" element={<PerfilPage />} />
          </Route>

          {/* Paginas de error */}
          <Route path="/acceso-denegado" element={<AccessDenied />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </ConfirmProvider>
        </ToastProvider>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
