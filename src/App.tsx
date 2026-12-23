import { ServerFormDialog, ImportConfigDialog } from './components/modals/ServerModals';
import { UpdateWizardDialog } from './components/modals/UpdateWizardDialog';
import { AppShell } from './components/shell/AppShell';
import { CommandPalette } from './components/shell/CommandPalette';
import { DesktopContextMenu } from './components/shell/DesktopContextMenu';
import { SplashScreen } from './components/shell/SplashScreen';
import { LiquidGlassSvgFilters } from './components/ui/LiquidGlass';
import { ToastProvider } from './components/ui/Toast';
import { ServerHubProvider, useServerHub } from './context/ServerHubContext';
import { AlertsPage } from './pages/AlertsPage';
import { ApiClientPage } from './pages/ApiClientPage';
import { DashboardPage } from './pages/DashboardPage';
import { DoctorPage } from './pages/DoctorPage';
import { EnvironmentsPage } from './pages/EnvironmentsPage';
import { FilesPage } from './pages/FilesPage';
import { GitPage } from './pages/GitPage';
import { GroupsPage } from './pages/GroupsPage';
import { LogsPage } from './pages/LogsPage';
import { McpPage } from './pages/McpPage';
import { MetricsPage } from './pages/MetricsPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PortsPage } from './pages/PortsPage';
import { ProcessesPage } from './pages/ProcessesPage';
import { RemoteServersPage } from './pages/RemoteServersPage';
import { ServersPage } from './pages/ServersPage';
import { SettingsPage } from './pages/SettingsPage';
import { TerminalPage } from './pages/TerminalPage';

function ActiveRouteView() {
  const {
    route,
    notFoundPath,
    loading,
    settings,
    addServerModalOpen,
    setAddServerModalOpen,
    importConfigModalOpen,
    setImportConfigModalOpen,
  } = useServerHub();

  const renderPage = () => {
    if (notFoundPath) {
      return <NotFoundPage path={notFoundPath} />;
    }
    switch (route) {
      case 'dashboard':
        return <DashboardPage />;
      case 'servers':
        return <ServersPage />;
      case 'groups':
        return <GroupsPage />;
      case 'logs':
        return <LogsPage />;
      case 'metrics':
        return <MetricsPage />;
      case 'processes':
        return <ProcessesPage />;
      case 'ports':
        return <PortsPage />;
      case 'files':
        return <FilesPage />;
      case 'git':
        return <GitPage />;
      case 'doctor':
        return <DoctorPage />;
      case 'api-client':
        return <ApiClientPage />;
      case 'terminal':
        return <TerminalPage />;
      case 'remote':
        return <RemoteServersPage />;
      case 'environments':
        return <EnvironmentsPage />;
      case 'alerts':
        return <AlertsPage />;
      case 'mcp':
        return <McpPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <>
      {settings.appearance.glassEffects && <LiquidGlassSvgFilters />}
      <AppShell>{renderPage()}</AppShell>
      <CommandPalette />
      <ServerFormDialog
        open={addServerModalOpen}
        onClose={() => setAddServerModalOpen(false)}
      />
      <ImportConfigDialog
        open={importConfigModalOpen}
        onClose={() => setImportConfigModalOpen(false)}
      />
      <UpdateWizardDialog />
      <DesktopContextMenu />
      <SplashScreen ready={!loading} />
    </>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <ServerHubProvider>
        <ActiveRouteView />
      </ServerHubProvider>
    </ToastProvider>
  );
}
