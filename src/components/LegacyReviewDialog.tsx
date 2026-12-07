import { useEffect, useRef, useState } from "react";
import { confirmLegacyReview, loadLegacyReview, prepareLegacyReview, previewLegacyReview, type LegacyReview } from "../services/legacyReviewService";
import { formatDatePtBr } from "../utils/date";
import { formatCurrencyFromCents as money } from "../utils/money";
import { Button } from "./Button";
import { Modal } from "./Modal";
import { Select } from "./Select";

type Props = {
  userId: string;
  onClose: () => void;
  onConfirmed: () => void;
};

export function LegacyReviewDialog({ userId, onClose, onConfirmed }: Props) {
  const storageKey = `fincontrol:legacy-review:${userId}`;
  const [pending, setPending] = useState<LegacyReview | null>(null);
  const [data, setData] = useState<Awaited<ReturnType<typeof loadLegacyReview>>>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<Awaited<ReturnType<typeof confirmLegacyReview>>>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const stored = localStorage.getItem(storageKey);
        if (stored) {
          setPending(JSON.parse(stored) as LegacyReview);
        } else {
          const preview = await loadLegacyReview(userId);
          if (active) setData(preview);
        }
      } catch {
        if (active) setError("Não foi possível carregar a revisão. Verifique sua conexão e tente novamente.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [attempt, storageKey, userId]);

  const preview = data ? previewLegacyReview(data, selected) : [];

  async function confirm() {
    if (saveLock.current) return;
    saveLock.current = true;
    setSaving(true);
    setError("");
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored && !pending) {
        setPending(JSON.parse(stored) as LegacyReview);
        return;
      }
      const review = pending ?? prepareLegacyReview(preview, selected);
      const serialized = JSON.stringify(review);
      if (stored && stored !== serialized) {
        setPending(JSON.parse(stored) as LegacyReview);
        return;
      }
      if (!stored) localStorage.setItem(storageKey, serialized);
      setPending(review);
      const outcome = await confirmLegacyReview(userId, review);
      if (localStorage.getItem(storageKey) === serialized) localStorage.removeItem(storageKey);
      setPending(null);
      setResult(outcome);
      onConfirmed();
    } catch {
      setError("A revisão não pôde ser concluída. Verifique a conexão e tente novamente. Se a revisão estiver pendente, use Retomar confirmação.");
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal isOpen title="Revisar lançamentos futuros antigos" onClose={onClose} closeDisabled={saving}
      footer={result ? <Button onClick={onClose}>Concluir</Button> : (
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Fechar</Button>
          {pending || preview.length > 0 ? (
            <Button onClick={() => void confirm()} disabled={saving}>
              {saving ? "Confirmando…" : pending ? "Retomar confirmação" : "Confirmar revisão"}
            </Button>
          ) : error ? <Button onClick={() => { setError(""); setLoading(true); setAttempt(attempt + 1); }}>Tentar novamente</Button> : null}
        </>
      )}>
      {error ? <p role="alert" className="mb-3 text-sm text-foreground">{error}</p> : null}
      {loading ? <p role="status">Carregando revisão…</p> : null}
      {result ? (
        <div role="status" className="space-y-3">
          <p>{result.conflicts.length ? "Os lançamentos alterados durante a revisão foram ignorados. Abra uma nova revisão para verificar os candidatos restantes." : "Revisão concluída."}</p>
          {result.accounts.map(({ id, name, before, after }) => (
            <section key={id} aria-label={name}>
              <h3 className="font-semibold">{name}</h3>
              <p>Saldo antes {money(before)}</p>
              <p>Saldo após a revisão {after === undefined ? "indisponível" : money(after)}</p>
            </section>
          ))}
        </div>
      ) : pending ? (
        <p role="status">{saving ? "Aplicando escolhas e reconstruindo os resumos…" : "Há uma revisão confirmada pendente neste navegador. Retome para concluir e conferir os saldos."}</p>
      ) : data ? (
        <div className="space-y-4">
          {preview.length === 0 ? <p>Nenhum lançamento futuro antigo para revisar.</p> : (
            <p>Estes lançamentos já entraram no saldo. Escolha quais devem passar a previstos e confirme a revisão.</p>
          )}
          {preview.map(({ account, items, projectedBalance }) => (
            <section key={account.id} aria-label={account.name} className="space-y-2 rounded-surface border border-border p-3">
              <h3 className="font-semibold">{account.name}</h3>
              <p className="text-sm">Saldo atual {money(account.currentBalanceInCents)}</p>
              <p className="text-sm font-semibold" aria-live="polite">Saldo após as escolhas {money(projectedBalance)}</p>
              <ul className="space-y-3">
                {items.map(({ candidate, deltaInCents }) => (
                  <li key={candidate.id}>
                    <label className="block text-sm">
                      <span className="block">{candidate.description || "Lançamento"} · {formatDatePtBr(candidate.date)} · {money(-deltaInCents)}</span>
                      <Select value={selected.has(candidate.id) ? "planned" : "keep"} onChange={(event) => {
                        const planned = event.target.value === "planned";
                        setSelected((previous) => {
                          const next = new Set(previous);
                          if (planned) next.add(candidate.id);
                          else next.delete(candidate.id);
                          return next;
                        });
                      }}>
                        <option value="keep">Manter como efetivado</option>
                        <option value="planned">Marcar como previsto</option>
                      </Select>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : null}
    </Modal>
  );
}
