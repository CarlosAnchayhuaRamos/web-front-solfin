import { escapePrintHtml, getPrintBrandMarkup, getPrintBrandStyles, printDocument } from '../../common/lib/print';
import { contractClauses, contractCompany } from './data';
import type { ApprovalRequest, ApprovalRequestFilters } from './types';
import type { CreditContractData } from './types';

export const getPendingRequests = (requests: ApprovalRequest[]) => {
  return requests.filter((request) => request.status === 'PENDING');
};

export const filterApprovalRequests = (requests: ApprovalRequest[], filters: ApprovalRequestFilters) => {
  return requests.filter((request) => {
    const requestedDate = request.requestedAt.slice(0, 10);
    const matchesStatus = filters.status === 'ALL' || request.status === filters.status;
    const matchesFrom = !filters.dateFrom || requestedDate >= filters.dateFrom;
    const matchesTo = !filters.dateTo || requestedDate <= filters.dateTo;

    return matchesStatus && matchesFrom && matchesTo;
  });
};

export const getApiErrorMessage = async (response: Response) => {
  try {
    const payload = (await response.json()) as { message?: string | string[] };

    if (Array.isArray(payload.message)) return payload.message.join(', ');
    if (payload.message) return payload.message;
    return 'No se pudo completar la operacion';
  } catch {
    return 'No se pudo completar la operacion';
  }
};

export const normalizeDateInput = (value: string) => {
  const digits = value.replace(/\D/g, '').slice(0, 8);

  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
};

export const getPenaltyClause = (terms: CreditContractData['penaltyTerms']) => {
  const calendar = terms.businessDaysFrom ? ` Desde ${terms.businessDaysFrom}, domingos y feriados nacionales de Peru no generan mora. Los vencimientos desde esa fecha en dias cerrados pasan al siguiente dia de atencion; sabados abiertos salvo feriado. La condonacion de mora acumulada no suspende la mora futura ni restablece el tope original.` : '';
  const grace = `Se aplican ${terms.graceDays} dias calendario de gracia; se cobran solo los dias posteriores a la gracia.${calendar}`;
  if (terms.method === 'FIXED_DAILY') return `Mora fija de S/ ${terms.fixedDailyAmount.toFixed(2)} por dia y por cuota con saldo pendiente. ${grace}`;
  const simple = `Mora simple de ${(terms.rate * 100).toFixed(3)}% diario sobre el saldo pendiente de la cuota, sin capitalizar mora.`;
  if (terms.method === 'CAPPED_SIMPLE') return `${simple} Tope acumulado por cuota: ${(terms.capRate * 100).toFixed(3)}% del importe original de la cuota. ${grace}`;
  return `${simple} ${grace}`;
};

const getContractParticipants = (contract: CreditContractData) => [
  ...(contract.hasGuarantor ? [{ role: 'AVAL', name: contract.guarantorFullName, phone: contract.guarantorPhone }] : []),
  ...(contract.hasSpouse ? [{ role: 'CÓNYUGE', name: contract.spouseFullName, phone: contract.spousePhone }] : []),
].map((person) => ({
  ...person,
  name: escapePrintHtml(person.name?.trim() || '______________________________'),
  phone: escapePrintHtml(person.phone?.trim() || '________________'),
}));

const getParticipantSignatures = (contract: CreditContractData) => getContractParticipants(contract)
  .map((person) => `<div class="signature"><strong>${person.role}</strong><br />${person.name}<br />Teléfono: ${person.phone}<br />DNI: ________________</div>`)
  .join('');

const getParticipantDetails = (contract: CreditContractData) => getContractParticipants(contract)
  .map((person) => `<p><strong>${person.role}:</strong> ${person.name}. Teléfono: ${person.phone}.</p>`)
  .join('');

export const printCreditContract = (printWindow: Window, contract: CreditContractData) => {
  const amount = formatContractMoney(contract.principalAmount);
  const amountWords = `${numberToSpanishWords(Math.floor(contract.principalAmount))} Y ${String(Math.round((contract.principalAmount % 1) * 100)).padStart(2, '0')}/100 SOLES`;
  const clientAddress = escapePrintHtml(contract.clientAddress?.trim() || '________________________________________');
  const clientDni = escapePrintHtml(contract.clientDni);
  const clientName = escapePrintHtml(contract.clientName.toUpperCase());
  const advisorName = escapePrintHtml(contract.advisorName);
  const approvedByName = escapePrintHtml(contract.approvedByName);
  const approvedDate = new Date(contract.approvedAt);
  const dateText = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'long', year: 'numeric' }).format(approvedDate).toUpperCase();
  const penaltyClause = getPenaltyClause(contract.penaltyTerms);
  const paymentFrequencyLabel = getPaymentFrequencyLabel(contract.paymentFrequency);
  const interestCalculationMethodLabel = getInterestCalculationMethodLabel(contract.interestCalculationMethod);
  const staticClauses = contractClauses.map(([title, body]) => `<h2>${title}</h2><p>${body}</p>`).join('');
  const participants = getContractParticipants(contract);
  const spouse = participants.find((person) => person.role === 'CÓNYUGE');
  const guarantor = participants.find((person) => person.role === 'AVAL');

  printWindow.document.open();
  printWindow.document.write(`
    <html>
      <head>
        <title>Contrato ${escapePrintHtml(contract.creditCode)}</title>
        <style>
          @page { margin: 18mm 16mm; size: A4; }
          body { color: #111; font-family: Arial, sans-serif; font-size: 9.5pt; line-height: 1.25; margin: 0; }
          h1 { font-size: 14pt; margin: 12px 0; text-align: center; }
          h2 { font-size: 9.5pt; margin: 9px 0 2px; }
          p { margin: 0 0 5px; text-align: justify; }
          .meta { display: grid; gap: 2px 12px; grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 8px 0 10px; }
          .meta p { margin: 0; text-align: left; }
          .signatures { display: grid; gap: 48px 24px; grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: 56px; break-inside: avoid; page-break-inside: avoid; text-align: center; }
          .signature { border-top: 1px solid #111; padding-top: 5px; overflow-wrap: anywhere; }
          ${getPrintBrandStyles()}
        </style>
      </head>
      <body>
        ${getPrintBrandMarkup(window.location.origin)}
        <h1>CONTRATO DE MUTUO</h1>
        <div class="meta">
          <p><strong>Crédito:</strong> ${escapePrintHtml(contract.creditCode)}</p>
          <p><strong>Asesor:</strong> ${advisorName}</p>
          <p><strong>Aprobado por:</strong> ${approvedByName}</p>
          <p><strong>Frecuencia:</strong> ${paymentFrequencyLabel}</p>
          <p><strong>Total:</strong> ${amount}</p>
        </div>
        <p>Conste por el presente documento el contrato de préstamo de dinero que se suscribe por duplicado, celebrado de una parte por <strong>${contractCompany.name}</strong>, con RUC ${contractCompany.ruc}, con domicilio en ${contractCompany.address}, a quien en adelante se denominará LA EMPRESA, debidamente representada por su Gerente General, la Sra. ${contractCompany.legalRepresentative}, identificada con DNI Nº ${contractCompany.legalRepresentativeDni}; y, de la otra parte, el(la) cliente(a), señor(a) <strong>${clientName}</strong>, identificado(a) con DNI Nº <strong>${clientDni}</strong>, de estado civil ____________________, señalando domicilio en <strong>${clientAddress}</strong>, a quien en adelante se denominará EL CLIENTE${spouse ? `; y el(la) cónyuge o conviviente de EL CLIENTE, señor(a) <strong>${spouse.name}</strong>` : ''}.</p>
        <h2>PRIMERO</h2>
        <p>LA EMPRESA, atendiendo a la solicitud de EL CLIENTE y a la información proporcionada por este, conviene en otorgarle un crédito ascendente a la suma de <strong>${amountWords}</strong> (${amount}), el mismo que será abonado a su cuenta _______________ en LA EMPRESA, a su entera conformidad, y se obliga a devolverlo en los términos pactados.</p>
        <h2>SEGUNDO</h2>
        <p>El préstamo otorgado generará un interés compensatorio bajo modalidad <strong>${interestCalculationMethodLabel}</strong>, con tasa de cálculo mensual de <strong>${(contract.interestRate * 100).toFixed(3)}%</strong>, conforme al cronograma anexo. ${penaltyClause}</p>
        ${getParticipantDetails(contract)}
        <h2>TERCERO</h2>
        <p>EL CLIENTE se compromete a devolver el préstamo otorgado en <strong>${contract.installmentCount} cuotas</strong> de frecuencia <strong>${paymentFrequencyLabel}</strong>, establecidas en el cronograma de pagos entregado a EL CLIENTE, el cual se anexa al presente.</p>
        ${staticClauses}
        ${spouse ? `<h2>CLÁUSULA ADICIONAL</h2>
        <p>Interviene en el presente contrato el(la) cónyuge o conviviente de EL CLIENTE, <strong>${spouse.name}</strong>, teléfono ${spouse.phone}, identificado(a) con DNI Nº ___________, con domicilio en _______________________________________, constituyéndose en co-deudor(a) de EL CLIENTE y asumiendo en forma solidaria todas las obligaciones hasta la total cancelación de la deuda, renunciando a su derecho de excusión.</p>` : ''}
        ${guarantor ? `<h2>SEGUNDA CLÁUSULA ADICIONAL</h2>
        <p>Interviene asimismo el(la) señor(a) <strong>${guarantor.name}</strong>, teléfono ${guarantor.phone}, identificado(a) con DNI Nº ___________, con domicilio en __________________________________________________, para constituirse como garante solidario de EL CLIENTE, asumiendo en forma solidaria todas las obligaciones hasta la cancelación total de la deuda, renunciando a su derecho de excusión.</p>` : ''}
        <p>Se suscribe el presente contrato por duplicado, en la ciudad de AYACUCHO, el ${dateText}.</p>
        <section class="signatures">
          <div class="signature"><strong>CLIENTE</strong><br />${clientName}<br />DNI ${clientDni}</div>
          ${getParticipantSignatures(contract)}
          <div class="signature"><strong>LA EMPRESA</strong><br />${contractCompany.legalRepresentative}</div>
          <div class="signature"><strong>ASESOR</strong><br />${advisorName}</div>
        </section>
      </body>
    </html>
  `);
  printWindow.document.close();
  printDocument(printWindow);
};

export const printApprovedPaymentSchedule = (printWindow: Window, contract: CreditContractData) => {
  const clientName = escapePrintHtml(contract.clientName);
  const creditCode = escapePrintHtml(contract.creditCode);
  const totalPrincipal = contract.schedules.reduce((total, schedule) => total + schedule.principal, 0);
  const totalInterest = contract.schedules.reduce((total, schedule) => total + schedule.interest, 0);
  const totalDue = contract.schedules.reduce((total, schedule) => total + schedule.totalDue, 0);
  const rows = contract.schedules
    .map(
      (schedule) => `
        <tr>
          <td>${schedule.installmentNo}</td>
          <td>${new Date(schedule.dueDate).toLocaleDateString('es-PE', { timeZone: 'UTC' })}</td>
          <td>${formatContractMoney(schedule.principal)}</td>
          <td>${formatContractMoney(schedule.interest)}</td>
          <td>${formatContractMoney(schedule.totalDue)}</td>
        </tr>
      `,
    )
    .join('');

  printWindow.document.open();
  printWindow.document.write(`
    <html>
      <head>
        <title>Cronograma ${creditCode}</title>
        <style>
          @page { margin: 16mm; size: A4; }
          body { color: #111827; font-family: Arial, sans-serif; font-size: 9pt; line-height: 1.2; margin: 0; }
          h1 { font-size: 14pt; margin: 12px 0 10px; text-align: center; }
          p { margin: 2px 0; }
          ${getPrintBrandStyles()}
          table { border-collapse: collapse; margin-top: 10px; width: 100%; font-size: 8.5pt; }
          th, td { border: 1px solid #d1d5db; padding: 3px 6px; text-align: right; }
          thead { display: table-header-group; }
          tr { break-inside: avoid; }
          th { background: #f3f4f6; }
          th:first-child, td:first-child, th:nth-child(2), td:nth-child(2) { text-align: left; }
          .meta { display: grid; gap: 3px 18px; grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 0 0 8px; }
          .meta p { margin: 0; }
          .table-total td { font-weight: 700; }
          .signatures { display: grid; gap: 56px; grid-template-columns: repeat(2, minmax(0, 1fr)); margin-top: 72px; page-break-inside: avoid; text-align: center; }
          .signature { border-top: 1px solid #111827; padding-top: 6px; }
          @media print { th { background: transparent; } }
        </style>
      </head>
      <body>
        ${getPrintBrandMarkup(window.location.origin)}
        <h1>Cronograma de pagos</h1>
        <section class="meta">
          <p><strong>Credito:</strong> ${creditCode}</p>
          <p><strong>Cliente:</strong> ${clientName}</p>
          <p><strong>Monto:</strong> ${formatContractMoney(contract.principalAmount)}</p>
          <p><strong>Tipo de interes:</strong> ${getInterestCalculationMethodLabel(contract.interestCalculationMethod)}</p>
          <p><strong>Frecuencia:</strong> ${getPaymentFrequencyLabel(contract.paymentFrequency)}</p>
        </section>
        <table>
          <thead><tr><th>Cuota</th><th>Vence</th><th>Capital</th><th>Interes</th><th>Total</th></tr></thead>
          <tbody>
            ${rows}
            <tr class="table-total">
              <td colspan="2">Total</td>
              <td>${formatContractMoney(totalPrincipal)}</td>
              <td>${formatContractMoney(totalInterest)}</td>
              <td>${formatContractMoney(totalDue)}</td>
            </tr>
          </tbody>
        </table>
        <section class="signatures">
          <div class="signature"><strong>CLIENTE</strong><br />${clientName}</div>
          <div class="signature"><strong>GERENTE DE LA EMPRESA</strong></div>
        </section>
      </body>
    </html>
  `);
  printWindow.document.close();
  printDocument(printWindow);
};

export const printDisbursementRequest = (printWindow: Window, contract: CreditContractData) => {
  const clientName = escapePrintHtml(contract.clientName);
  const clientDni = escapePrintHtml(contract.clientDni);
  const approvedByName = escapePrintHtml(contract.approvedByName);
  const advisorName = escapePrintHtml(contract.advisorName);

  printWindow.document.open();
  printWindow.document.write(`
    <html>
      <head>
        <title>Solicitud de desembolso ${escapePrintHtml(contract.creditCode)}</title>
        <style>
          @page { margin: 18mm; size: A4; }
          body { color: #111827; font-family: Arial, sans-serif; margin: 0; }
          h1 { font-size: 20px; margin: 24px 0; text-align: center; }
          p { line-height: 1.6; margin: 10px 0; }
          .details { border: 1px solid #9ca3af; display: grid; gap: 8px; margin: 24px 0; padding: 16px; }
          .signatures { display: grid; gap: 56px; grid-template-columns: repeat(2, minmax(0, 1fr)); margin-top: 64px; text-align: center; break-inside: avoid; page-break-inside: avoid; }
          .signature { border-top: 1px solid #111827; padding-top: 6px; overflow-wrap: anywhere; }
          .details p { overflow-wrap: anywhere; }
          ${getPrintBrandStyles()}
        </style>
      </head>
      <body>
        ${getPrintBrandMarkup(window.location.origin)}
        <h1>SOLICITUD DE DESEMBOLSO DE DINERO</h1>
        <p>Se solicita realizar el desembolso correspondiente al credito aprobado con los siguientes datos:</p>
        <section class="details">
          <p><strong>Credito:</strong> ${escapePrintHtml(contract.creditCode)}</p>
          <p><strong>Cliente:</strong> ${clientName}</p>
          <p><strong>DNI:</strong> ${clientDni}</p>
          <p><strong>Monto a desembolsar:</strong> ${formatContractMoney(contract.principalAmount)}</p>
          ${getParticipantDetails(contract)}
          <p><strong>Fecha de aprobacion:</strong> ${new Date(contract.approvedAt).toLocaleString('es-PE')}</p>
          <p><strong>Aprobado por:</strong> ${approvedByName}</p>
          <p><strong>Asesor:</strong> ${advisorName}</p>
        </section>
        <section class="signatures">
          <div class="signature"><strong>CLIENTE</strong><br />${clientName}<br />DNI ${clientDni}</div>
          <div class="signature"><strong>RESPONSABLE DE DESEMBOLSO</strong></div>
          ${getParticipantSignatures(contract)}
        </section>
      </body>
    </html>
  `);
  printWindow.document.close();
  printDocument(printWindow);
};

const formatContractMoney = (value: number) => {
  return new Intl.NumberFormat('es-PE', { currency: 'PEN', minimumFractionDigits: 2, style: 'currency' }).format(value);
};

const numberToSpanishWords = (value: number): string => {
  if (value === 0) return 'CERO';
  if (value < 0) return `MENOS ${numberToSpanishWords(Math.abs(value))}`;
  if (value < 30) return units[value];
  if (value < 100) {
    const remainder = value % 10;
    if (!remainder) return tens[Math.floor(value / 10)];
    return `${tens[Math.floor(value / 10)]} Y ${numberToSpanishWords(remainder)}`;
  }
  if (value === 100) return 'CIEN';
  if (value < 1000) {
    const remainder = value % 100;
    const prefix = hundreds[Math.floor(value / 100)];
    if (!remainder) return prefix;
    return `${prefix} ${numberToSpanishWords(remainder)}`;
  }
  if (value === 1000) return 'MIL';
  if (value < 2000) return `MIL ${numberToSpanishWords(value % 1000)}`;
  if (value < 1_000_000) {
    const remainder = value % 1000;
    const prefix = `${numberToSpanishWords(Math.floor(value / 1000))} MIL`;
    if (!remainder) return prefix;
    return `${prefix} ${numberToSpanishWords(remainder)}`;
  }
  return String(value);
};

const units = [
  'CERO', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE',
  'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE', 'VEINTIUNO', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO',
  'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE',
];
const tens = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const hundreds = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

const getPaymentFrequencyLabel = (paymentFrequency: CreditContractData['paymentFrequency']) => {
  if (paymentFrequency === 'DAILY') return 'Diario';
  if (paymentFrequency === 'WEEKLY') return 'Semanal';
  return 'Mensual';
};

const getInterestCalculationMethodLabel = (method: CreditContractData['interestCalculationMethod']) => {
  if (method === 'EQUAL_INSTALLMENTS') return 'Cuotas iguales';
  return 'Continuo';
};
