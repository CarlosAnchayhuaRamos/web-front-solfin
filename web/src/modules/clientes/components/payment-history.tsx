import { useState } from 'react';
import { Button } from '../../../common/components/Button';
import { apiBaseUrl, apiFetch } from '../../../common/api/client';
import { formatMoney } from '../../../common/lib/format';
import { usePaymentHistory } from '../hooks';
import { getApiErrorMessage } from '../lib';
import type { PaymentVoucher } from '../types';

interface PaymentHistoryProps {
  creditId: string;
  print: (voucher: PaymentVoucher, target: Window, reversed: boolean) => void;
}

export function PaymentHistory({ creditId, print }: PaymentHistoryProps) {
  const history = usePaymentHistory(creditId);
  const [printing, setPrinting] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  const reprint = async (id: string) => {
    let target: Window | null = null;
    setPrinting(id);
    setPrintError(null);
    try {
      target = window.open('', '_blank', 'width=960,height=680');
      if (!target) { setPrintError('Permita ventanas emergentes para imprimir'); return; }
      const response = await apiFetch(`${apiBaseUrl}/credits/${creditId}/receipts/${id}`, { cache: 'no-store' });
      if (!response.ok) { target.close(); setPrintError(await getApiErrorMessage(response)); return; }
      const result = await response.json() as { voucher: PaymentVoucher; reversed: boolean };
      print(result.voucher, target, result.reversed);
    } catch { target?.close(); setPrintError('No se pudo recuperar el comprobante'); }
    finally { setPrinting(null); }
  };
  if (history.error) return <div role="alert"><p className="message--error">{history.error}</p><Button variant="outline" onClick={history.retry}>Reintentar</Button></div>;
  if (history.loading) return <p role="status">Cargando pagos...</p>;
  if (!history.data) return <p>Historial no disponible.</p>;
  if (!history.data.total) return <p>No hay comprobantes de pago registrados.</p>;
  return <>
    {printError ? <p role="alert" className="message--error">{printError}</p> : null}
    <div className="table-wrap"><table className="table">
      <thead><tr><th>Fecha de pago</th><th>Monto</th><th>Cuotas</th><th>Estado</th><th>Comprobante</th></tr></thead>
      <tbody>{history.data.items.map((payment) => <tr key={payment.id}>
        <td>{new Date(payment.paidAt).toLocaleString('es-PE', { timeZone: 'America/Lima' })}</td>
        <td className="money">{formatMoney(payment.amount)}</td>
        <td>{payment.scheduleNumbers.join(', ') || '-'}</td>
        <td>{payment.reversed ? 'Revertido' : 'Vigente'}</td>
        <td><Button variant="outline" disabled={Boolean(printing)} onClick={() => void reprint(payment.id)}>{printing === payment.id ? 'Preparando...' : 'Reimprimir'}</Button></td>
      </tr>)}</tbody>
    </table></div>
    <div className="actions">
      <Button variant="outline" disabled={history.page === 1} onClick={() => history.setPage(history.page - 1)}>Anterior</Button>
      <span>Pagina {history.page} de {Math.max(1, Math.ceil(history.data.total / history.data.pageSize))}</span>
      <Button variant="outline" disabled={history.page * history.data.pageSize >= history.data.total} onClick={() => history.setPage(history.page + 1)}>Siguiente</Button>
    </div>
  </>;
}
