import { HashRouter, Route, Routes } from "react-router";
import { HomePage } from "./features/home/HomePage";
import { Workspace } from "./features/workspace/Workspace";

export default function App() {
  // HashRouter: the desktop app has no server that maps other paths to index.html.
  return (
    <HashRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/projects/:projectId/:view?" element={<Workspace />} />
      </Routes>
    </HashRouter>
  );
}
