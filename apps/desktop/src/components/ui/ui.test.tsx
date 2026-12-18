import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { AppShell } from "../layout/AppShell";
import { Button, Card, Dialog, DialogContent, DialogTrigger, TextField } from ".";

describe("Button", () => {
  it("is a non-submit button by default and calls onClick", () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveAttribute("type", "button");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe("Card", () => {
  it("shows the title as a heading", () => {
    render(<Card title="Create a project">body</Card>);
    expect(screen.getByRole("heading", { name: "Create a project" })).toBeInTheDocument();
  });
});

describe("TextField", () => {
  it("connects the label and the error to the input", () => {
    render(<TextField label="Name" error="The name is required." />);
    const input = screen.getByLabelText("Name");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("The name is required.");
  });

  it("is valid without an error", () => {
    render(<TextField label="Name" hint="Max 100 characters." />);
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
  });
});

describe("Dialog", () => {
  it("opens with an accessible title and closes", () => {
    render(
      <Dialog>
        <DialogTrigger asChild>
          <Button>New project</Button>
        </DialogTrigger>
        <DialogContent title="New project">content</DialogContent>
      </Dialog>,
    );
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    expect(screen.getByRole("dialog", { name: "New project" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("AppShell", () => {
  it("renders the main navigation, content and status", () => {
    render(
      <MemoryRouter>
        <AppShell status="ready">page</AppShell>
      </MemoryRouter>,
    );
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("page");
    expect(screen.getByRole("contentinfo")).toHaveTextContent("ready");
  });
});
