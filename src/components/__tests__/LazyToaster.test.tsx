import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { toast } from "sonner";
import { LazyToaster } from "@/components/LazyToaster";

describe("LazyToaster", () => {
  it("affiche un toast émis avant son chargement, sans le doubler", async () => {
    act(() => { toast.error("Échec avant chargement"); });
    render(<LazyToaster />);
    expect(await screen.findByText("Échec avant chargement", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getAllByText("Échec avant chargement")).toHaveLength(1);
    act(() => { toast.success("Après chargement"); });
    expect(await screen.findByText("Après chargement")).toBeInTheDocument();
  });
});
