import { Button } from '../../../common/components/Button';
import { formatMoney } from '../../../common/lib/format';
import { usePenaltyWaiver } from '../hooks';
import type { ClientCredit, PenaltyWaiverRequest } from '../types';

interface PenaltyWaiverProps {
  credit: ClientCredit;
  refresh: () => Promise<void>;
  close: () => void;
}

export function PenaltyWaiver({ credit, refresh, close }: PenaltyWaiverProps) {
  const form = usePenaltyWaiver(credit.id, refresh);
  if (form.result) return <section role="status">
    <p>Condonacion registrada: {formatMoney(form.result.amount)}. Mora pendiente: {formatMoney(form.result.remainingPenalty)}.</p>
    <Button variant="outline" onClick={close}>Cerrar</Button>
  </section>;
  return <section className="credit-reversal" aria-label={`Condonar mora de ${credit.code}`}>
    <h3>Condonar mora - {credit.code}</h3>
    <p>Mora pendiente: {formatMoney(credit.overdueAmount)}</p>
    <div className="form-grid">
      <label>Condonacion<select disabled={form.locked} value={form.mode} onChange={(event) => form.setMode(event.target.value as PenaltyWaiverRequest['mode'])}>
        <option value="PARTIAL">Parcial</option><option value="FULL">Total acumulada</option>
      </select></label>
      {form.mode === 'PARTIAL' ? <label>Monto (S/)<input type="number" min="0.01" max={credit.overdueAmount} step="0.01" value={form.amount} disabled={form.locked} onChange={(event) => form.setAmount(event.target.value)} /></label> : null}
      <label>Motivo<input maxLength={500} value={form.reason} disabled={form.locked} onChange={(event) => form.setReason(event.target.value)} /></label>
    </div>
    {form.error ? <p role="alert" className="message--error">{form.error}</p> : null}
    <div className="actions">
      <Button variant="destructive" disabled={form.busy || !form.reason.trim() || (form.mode === 'PARTIAL' && (!Number.isFinite(Number(form.amount)) || Number(form.amount) <= 0 || Number(form.amount) > credit.overdueAmount))} onClick={() => void form.submit()}>{form.busy ? 'Procesando...' : 'Confirmar condonacion'}</Button>
      <Button variant="outline" disabled={form.busy} onClick={close}>Cerrar</Button>
    </div>
  </section>;
}
