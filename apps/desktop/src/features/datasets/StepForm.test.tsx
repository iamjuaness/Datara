import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { dataset, mockBackend } from "../../test/backend";
import { StepForm, type Op } from "./StepForm";

function show(op: Op, columns: string[], numbers: string[]) {
  mockBackend(undefined, [dataset]);
  const onAdd = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <StepForm op={op} columns={columns} numbers={numbers} datasets={[{ id: dataset.id, name: dataset.name }]} onAdd={onAdd} />
    </QueryClientProvider>,
  );
  return { onAdd, add: () => fireEvent.click(screen.getByRole("button", { name: "Add step" })) };
}

it("joins two tables with the columns that have the same name", async () => {
  const { onAdd, add } = show("join", ["Order ID", "Producto"], []);
  await screen.findByRole("option", { name: "producto" });
  add();
  expect(onAdd).toHaveBeenCalledWith({ op: "join", dataset_id: dataset.id, version_id: null, how: "left", on: [{ left: "Producto", right: "producto" }] });
});

it("groups with the selected summary and offers only numbers for a sum", () => {
  const { onAdd, add } = show("aggregate", ["Region", "Sales"], ["Sales"]);
  add();
  expect(onAdd).toHaveBeenLastCalledWith({ op: "aggregate", by: [], aggregations: [{ function: "count", column: null }] });
  fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "sum" } });
  fireEvent.click(screen.getByLabelText("Region"));
  add();
  expect(onAdd).toHaveBeenLastCalledWith({ op: "aggregate", by: ["Region"], aggregations: [{ function: "sum", column: "Sales" }] });
});
