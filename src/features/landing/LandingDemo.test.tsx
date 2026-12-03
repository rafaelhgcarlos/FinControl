import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { LandingPage } from "../../pages/LandingPage";
import { LandingDemo } from "./LandingDemo";

describe("demonstração pública", () => {
  it("abre as faturas e exibe os itens da fatura selecionada", () => {
    render(<LandingDemo id="demo" />);
    fireEvent.click(screen.getByRole("tab", { name: "Faturas" }));

    const panel = screen.getByRole("tabpanel", { name: "Faturas" });
    expect(within(panel).getByText("Primeiro vencimento")).toBeVisible();
    expect(within(panel).getByText(/R\$ 445,00/)).toBeVisible();
    expect(within(panel).getByText("Mercado da Vila")).toBeVisible();

    fireEvent.click(within(panel).getByRole("button", { name: /Cartão Horizonte.*25\/05/ }));
    const items = within(panel).getByRole("region", { name: "Itens do Cartão Horizonte" });
    expect(within(items).getByText("Padaria da Praça")).toBeVisible();
    expect(within(items).getByText(/R\$ 55,00/)).toBeVisible();
    expect(within(items).getByText(/R\$ 140,00/)).toBeVisible();
    expect(within(panel).queryByText("Mercado da Vila")).not.toBeInTheDocument();
  });

  it("usa as setas para trocar de aba e detalha as despesas por categoria", () => {
    render(<LandingDemo id="demo" />);
    const accountsTab = screen.getByRole("tab", { name: "Contas" });
    accountsTab.focus();
    fireEvent.keyDown(accountsTab, { key: "ArrowLeft" });
    const spendingTab = screen.getByRole("tab", { name: "Gastos" });
    expect(spendingTab).toHaveFocus();
    expect(spendingTab).toHaveAttribute("aria-selected", "true");

    const panel = screen.getByRole("tabpanel", { name: "Gastos" });
    expect(within(panel).getByText(/R\$ 1\.000,00/)).toBeVisible();
    expect(within(panel).getByText("58%")).toBeVisible();
    fireEvent.click(within(panel).getByRole("button", { name: /Transporte.*20%/ }));
    const details = within(panel).getByRole("region", { name: "Lançamentos de Transporte" });
    expect(within(details).getByText("Metrô e ônibus")).toBeVisible();
    expect(within(details).getByText("Abastecimento")).toBeVisible();
    expect(within(panel).queryByText(/Pagamento da fatura/)).not.toBeInTheDocument();
  });

  it("oculta e revela todos os saldos da aba Contas", () => {
    render(<LandingDemo id="demo" />);
    const panel = screen.getByRole("tabpanel", { name: "Contas" });
    expect(within(panel).getByText(/R\$ 2\.500,00/)).toBeVisible();
    expect(within(panel).getByText(/R\$ 1\.850,00/)).toBeVisible();
    expect(within(panel).getByText(/R\$ 650,00/)).toBeVisible();

    fireEvent.click(within(panel).getByRole("button", { name: "Ocultar saldo" }));
    expect(within(panel).queryByText(/R\$/)).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "Mostrar saldo" }));
    expect(within(panel).getByText(/R\$ 2\.500,00/)).toBeVisible();
  });

  it("leva o foco à única demonstração e preserva os destinos de acesso", () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const demo = screen.getByRole("region", { name: "Demonstração" });
    fireEvent.click(screen.getByRole("link", { name: "Explorar demonstração" }));
    expect(demo).toHaveFocus();
    const header = screen.getByRole("navigation", { name: "Acesso" });
    expect(within(header).getByRole("link", { name: "Entrar" })).toHaveAttribute("href", "/login");
    expect(within(header).getByRole("link", { name: "Criar conta" })).toHaveAttribute("href", "/register");
  });
});
