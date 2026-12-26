import { lazy, Suspense } from "react";
import { HashRouter, Route, Routes } from "react-router";
import { HomePage } from "./features/home/HomePage";

// The charts and the editors are most of the code. The home page shows without them.
const Workspace = lazy(() => import("./features/workspace/Workspace").then((m) => ({ default: m.Workspace })));

export default function App() {
  // HashRouter: the desktop app has no server that maps other paths to index.html.
  return (
    <HashRouter>
      <Suspense>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/projects/:projectId/:view?" element={<Workspace />} />
        </Routes>
      </Suspense>
    </HashRouter>
  );
}
