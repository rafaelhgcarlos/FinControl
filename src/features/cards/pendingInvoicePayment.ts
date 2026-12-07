import { firestore } from "../../firebase/config";
import { PaymentRejectedError, payInvoice, type InvoicePaymentRequest } from "./services/cardPaymentsService";

function storageKey(userId: string, invoiceId: string) {
  return `fincontrol:invoice-payment:${firestore.app.options.projectId}:${userId}:${invoiceId}`;
}

export function readPendingInvoicePayment(userId: string, invoiceId: string): InvoicePaymentRequest | undefined {
  try {
    const stored = localStorage.getItem(storageKey(userId, invoiceId));
    return stored ? JSON.parse(stored) as InvoicePaymentRequest : undefined;
  } catch {
    return undefined;
  }
}

export async function submitConfirmedInvoicePayment(userId: string, request: InvoicePaymentRequest) {
  const key = storageKey(userId, request.invoiceId);
  async function submit() {
    const pending = readPendingInvoicePayment(userId, request.invoiceId);
    if (pending && pending.operationId !== request.operationId) {
      throw new Error("Já existe um pagamento a confirmar. Feche esta janela e escolha Retomar pagamento.");
    }
    // Salva a confirmação antes da primeira tentativa para sobreviver à perda da resposta.
    localStorage.setItem(key, JSON.stringify(request));
    try {
      const result = await payInvoice(userId, request);
      localStorage.removeItem(key);
      return result;
    } catch (error) {
      if (error instanceof PaymentRejectedError) localStorage.removeItem(key);
      throw error;
    }
  }
  return navigator.locks ? navigator.locks.request(key, submit) : submit();
}
