import React, { useRef, useEffect, useState, useCallback } from 'react';
import {
  KiteWebSocketClient,
  KiteStreamTick,
  TickerHealthState,
  WebSocketConnectionStatus
} from '../utils/kiteTickerManager.js';

export interface UseKiteTickerSyncProps {
  apiKey: string;
  accessToken: string;
  onTicksReceived: (ticks: KiteStreamTick[]) => void;
  onHealthUpdate?: (health: TickerHealthState) => void;
}

export interface UseKiteTickerSyncResult {
  wsStatus: WebSocketConnectionStatus;
  tickerHealth: TickerHealthState | null;
  connectTicker: (tokens: number[]) => void;
  updateSubscriptions: (tokens: number[]) => void;
  disconnectTicker: () => void;
  isWsHealthy: boolean;
}

/**
 * Dedicated Hook: Handles Kite WebSocket lifecycle, dynamic subscription batching,
 * heartbeat monitoring, and 4 explicit connection statuses:
 * 'CONNECTED' | 'DEGRADED' | 'HTTP FALLBACK' | 'DISCONNECTED'.
 */
export function useKiteTickerSync({
  apiKey,
  accessToken,
  onTicksReceived,
  onHealthUpdate
}: UseKiteTickerSyncProps): UseKiteTickerSyncResult {
  const [wsStatus, setWsStatus] = useState<WebSocketConnectionStatus>('DISCONNECTED');
  const [tickerHealth, setTickerHealth] = useState<TickerHealthState | null>(null);
  const clientRef = useRef<KiteWebSocketClient | null>(null);
  const isHealthyRef = useRef<boolean>(false);
  const onTicksRef = useRef(onTicksReceived);
  const onHealthRef = useRef(onHealthUpdate);

  useEffect(() => {
    onTicksRef.current = onTicksReceived;
  }, [onTicksReceived]);

  useEffect(() => {
    onHealthRef.current = onHealthUpdate;
  }, [onHealthUpdate]);

  const handleHealth = useCallback((health: TickerHealthState) => {
    setTickerHealth(health);
    setWsStatus(health.connectionStatus);
    isHealthyRef.current = health.status === 'HEALTHY';
    if (onHealthRef.current) {
      onHealthRef.current(health);
    }
  }, []);

  const handleTicks = useCallback((ticks: KiteStreamTick[]) => {
    if (onTicksRef.current) {
      onTicksRef.current(ticks);
    }
  }, []);

  const connectTicker = useCallback((tokens: number[]) => {
    const validKey = apiKey || (typeof localStorage !== 'undefined' ? localStorage.getItem('zerodha_api_key') || '' : '');
    const validToken = accessToken || (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('zerodha_access_token') || '' : '');

    if (!validKey || !validToken || tokens.length === 0) {
      return;
    }

    if (!clientRef.current) {
      clientRef.current = new KiteWebSocketClient({
        apiKey: validKey,
        accessToken: validToken,
        onTicks: handleTicks,
        onHealth: handleHealth
      });
      clientRef.current.connect(tokens);
    } else {
      clientRef.current.updateSubscriptions(tokens);
    }
  }, [apiKey, accessToken, handleTicks, handleHealth]);

  const updateSubscriptions = useCallback((tokens: number[]) => {
    if (clientRef.current) {
      clientRef.current.updateSubscriptions(tokens);
    } else {
      connectTicker(tokens);
    }
  }, [connectTicker]);

  const disconnectTicker = useCallback(() => {
    if (clientRef.current) {
      clientRef.current.disconnect();
      clientRef.current = null;
    }
    setWsStatus('DISCONNECTED');
    isHealthyRef.current = false;
  }, []);

  // Cleanup on unmount or credential revocation
  useEffect(() => {
    return () => {
      disconnectTicker();
    };
  }, [apiKey, accessToken, disconnectTicker]);

  return {
    wsStatus,
    tickerHealth,
    connectTicker,
    updateSubscriptions,
    disconnectTicker,
    isWsHealthy: isHealthyRef.current
  };
}
