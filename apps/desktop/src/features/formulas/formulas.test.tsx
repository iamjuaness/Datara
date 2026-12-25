import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { FormulaInput } from "./FormulaInput";
import { FUNCTION_GROUPS } from "./functions";
import { suggest } from "./suggest";

describe("suggest", () => {
  const names = ["Sales", "Net sales", "Region"];
  it("completes functions and columns", () => {
    expect(suggest("SU", 2, names).map((s) => s.label)).toEqual(["SUM", "SUMX", "SUMIF", "SUMIFS", "SUBSTITUTE"]);
    expect(suggest("SUM([sal", 8, names)).toEqual([
      { label: "Sales", detail: "Column", insert: "[Sales]", start: 4 },
      { label: "Net sales", detail: "Column", insert: "[Net sales]", start: 4 },
    ]);
  });

  it("completes the columns of a table", () => {
    const all = ["Sales", "'Old orders'[Sales]", "'Clients'[Name]"];
    expect(suggest("SUM(Clients[", 12, all)).toEqual([
      { label: "'Clients'[Name]", detail: "Column", insert: "'Clients'[Name]", start: 4 },
    ]);
    expect(suggest("name", 4, all).map((s) => s.insert)).toEqual(["'Clients'[Name]"]);
  });

  it("gives nothing in a text and after a closed column", () => {
    expect(suggest('IF([Region] = "su', 17, names)).toEqual([]);
    expect(suggest("[Sales]", 7, names)).toEqual([]);
  });
});

describe("FUNCTION_GROUPS", () => {
  it("gives a name to each function", () => {
    const names = FUNCTION_GROUPS.flatMap((g) => g.functions.map((f) => f.name));
    expect(names.filter((n) => n === "&")).toHaveLength(1);
  });
});

describe("FormulaInput", () => {
  function Box({ onSubmit }: { onSubmit: () => void }) {
    const [value, setValue] = useState("");
    return <FormulaInput label="Formula" value={value} onChange={setValue} names={["Sales"]} onSubmit={onSubmit} />;
  }

  it("accepts a suggestion with Tab and submits with Enter", () => {
    const submit = vi.fn();
    render(<Box onSubmit={submit} />);
    const box = screen.getByRole<HTMLTextAreaElement>("combobox", { name: "Formula" });
    fireEvent.change(box, { target: { value: "[Sa", selectionStart: 3 } });
    fireEvent.keyDown(box, { key: "Tab" });
    expect(box.value).toBe("[Sales]");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(submit).toHaveBeenCalledOnce();
  });
});
