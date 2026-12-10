import { getAuthToken } from './api';
import type { OrderStatus } from '../shared/orderLogic';
import type { DocumentStage } from '../shared/realtimeOrderLogic';

export interface LiveOrderEvent {
  eventId: string;
  kind:
    | 'admin_new_order'
    | 'admin_new_user'
    | 'admin_payment_submitted'
    | 'order_status_updated'
    | 'customer_document_ready';
  orderId: number;
  orderNumber: string;
  userId: number;
  customerName: string;
  customerEmail: string;
  serviceTitle: string;
  projectTitle: string;
  amountPaise: number;
  isFreeEdit: boolean;
  previousStatus: string;
  newStatus: OrderStatus;
  previousStage: string;
  documentStage: DocumentStage;
  message: string;
  createdAt: string;
}

export function subscribeLiveOrderStream(
  onEvent: (event: LiveOrderEvent) => void,
  onConnected?: () => void,
): () => void {
  const controller = new AbortController();
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = async () => {
    if (stopped) return;
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
      'X-Requested-With': 'ProjectMarketSPA',
    };
    const token = getAuthToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    try {
      const res = await fetch('/api/events/stream', {
        method: 'GET',
        headers,
        credentials: 'include',
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        if (!stopped && res.status !== 401 && res.status !== 403) {
          retryTimer = setTimeout(() => void connect(), 4000);
        }
        return;
      }

      onConnected?.();

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);

          let eventName = 'message';
          const dataLines: string[] = [];
          for (const rawLine of frame.split('\n')) {
            const line = rawLine.replace(/\r$/, '');
            if (!line || line.startsWith(':')) continue;
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }

          if (eventName === 'order_event' && dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join('\n')) as LiveOrderEvent;
              onEvent(parsed);
            } catch {
              // Ignore malformed SSE event payload
            }
          }
          boundary = buffer.indexOf('\n\n');
        }
      }

      if (!stopped) {
        retryTimer = setTimeout(() => void connect(), 3000);
      }
    } catch {
      if (!stopped && !controller.signal.aborted) {
        retryTimer = setTimeout(() => void connect(), 4000);
      }
    }
  };

  void connect();

  return () => {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    controller.abort();
  };
}
