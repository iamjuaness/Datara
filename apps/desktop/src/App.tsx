import { useAppInfo } from "./features/app/app-info";

export default function App() {
  const appInfo = useAppInfo();

  return (
    <main className="app">
      <h1>Datara</h1>
      <p>Discover what data holds.</p>
      <footer className="app-footer">
        {appInfo.isSuccess && (
          <span>
            Version {appInfo.data.version} · Tauri {appInfo.data.tauri_version}
          </span>
        )}
        {appInfo.isError && <span role="alert">{appInfo.error.message}</span>}
      </footer>
    </main>
  );
}
