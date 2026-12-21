export type DeliveryHealth = {
  enabled: boolean; transport: boolean; maxBytes: number; maxSeconds: number; maxStaticSeconds: number;
};
export type DeliveryStatus = {
  id: string;
  state: 'pending' | 'available' | 'awaiting_operator' | 'processing' | 'accepted' | 'failed' | 'uncertain' | 'expired' | 'rejected';
  expires: number;
  code?: string;
  botUrl?: string;
};

export async function deliveryJson<T>(url: string, signal: AbortSignal, options?: RequestInit, timeout = 4500): Promise<T> {
  const response = await fetch(url, {
    ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]), cache: 'no-store',
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
  });
  if (!response.headers.get('content-type')?.startsWith('application/json')) throw new Error('Serviço local indisponível.');
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? 'Serviço local indisponível.');
  return data;
}
