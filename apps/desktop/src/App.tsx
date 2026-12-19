import { HashRouter, Route, Routes } from "react-router";
import { AppShell } from "./components/layout/AppShell";
import { useAppInfo } from "./features/app/app-info";
import { ChartPage } from "./features/charts/ChartPage";
import { DashboardPage } from "./features/charts/DashboardPage";
import { DatasetPage } from "./features/datasets/DatasetPage";
import { HomePage } from "./features/home/HomePage";
import { ProjectPage } from "./features/projects/ProjectPage";

export default function App() {
  const appInfo = useAppInfo();

  const status = (
    <>
      {appInfo.isSuccess && (
        <span>
          Version {appInfo.data.version} · Tauri {appInfo.data.tauri_version}
        </span>
      )}
      {appInfo.isError && (
        <span role="alert" className="text-danger-text">
          {appInfo.error.message}
        </span>
      )}
    </>
  );

  // HashRouter: the desktop app has no server that maps other paths to index.html.
  return (
    <HashRouter>
      <AppShell status={status}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/projects/:projectId" element={<ProjectPage />} />
          <Route path="/projects/:projectId/datasets/:datasetId" element={<DatasetPage />} />
          <Route path="/projects/:projectId/charts/:chartId" element={<ChartPage />} />
          <Route path="/projects/:projectId/dashboards/:dashboardId" element={<DashboardPage />} />
        </Routes>
      </AppShell>
    </HashRouter>
  );
}
