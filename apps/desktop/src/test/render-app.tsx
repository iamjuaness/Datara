// The app loads this code with the first project. The first load is slow in a test, so it comes first here.
import "../features/workspace/Workspace";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import App from "../App";

/** Renders the whole app with a fresh query cache at the given hash route. */
export function renderApp(route = "/") {
  window.location.hash = route;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}
