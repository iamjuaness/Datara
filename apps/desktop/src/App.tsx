import { AppShell } from "./components/layout/AppShell";
import { useAppInfo } from "./features/app/app-info";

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

  return (
    <AppShell status={status}>
      <h1 className="text-2xl font-semibold tracking-tight">Datara</h1>
      <p className="mt-1 text-text-muted">Discover what data holds.</p>
    </AppShell>
  );
}
