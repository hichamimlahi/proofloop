import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { API_URL, getDemoToken } from './api';
import { applyRunEvent } from './lib/runData';

const initialState = { runId: null, events: [] };

function reducer(state, action) {
  if (action.type === 'clear') return initialState;
  if (action.type === 'event') return applyRunEvent(state, action.event);
  return state;
}

export function useRunEvents({ enabled = true, tokenReady = false } = {}) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [socketState, setSocketState] = useState('connecting');
  const timers = useRef([]);

  const stopReplay = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
  }, []);

  const clear = useCallback(() => {
    stopReplay();
    dispatch({ type: 'clear' });
  }, [stopReplay]);

  const replay = useCallback((events, { speed = 2 } = {}) => {
    stopReplay();
    dispatch({ type: 'clear' });
    if (!Array.isArray(events) || events.length === 0) return 0;

    const safeSpeed = Math.min(5, Math.max(0.25, Number(speed) || 1));
    let elapsed = 0;
    events.forEach((event, index) => {
      if (index > 0) {
        const current = new Date(event.timestamp).getTime();
        const previous = new Date(events[index - 1].timestamp).getTime();
        const rawGap = current - previous;
        const gap = Number.isFinite(rawGap) && rawGap > 0 ? rawGap : 800;
        elapsed += Math.min(2000, Math.max(400, gap)) / safeSpeed;
      }
      timers.current.push(window.setTimeout(() => {
        dispatch({ type: 'event', event });
      }, elapsed));
    });
    return elapsed;
  }, [stopReplay]);

  useEffect(() => {
    if (!enabled) {
      setSocketState('paused');
      return undefined;
    }

    setSocketState('connecting');
    const socket = io(API_URL, {
      auth: { token: getDemoToken() },
      timeout: 5000,
      reconnection: true,
      reconnectionAttempts: 6,
      reconnectionDelayMax: 4000,
    });
    const onEvent = (event) => dispatch({ type: 'event', event });
    const onConnect = () => setSocketState('connected');
    const onDisconnect = () => setSocketState('disconnected');
    const onError = () => setSocketState('error');

    socket.on('run:event', onEvent);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onError);

    return () => {
      socket.off('run:event', onEvent);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onError);
      socket.disconnect();
      stopReplay();
    };
  }, [enabled, stopReplay, tokenReady]);

  useEffect(() => stopReplay, [stopReplay]);
  return { ...state, socketState, replay, stopReplay, clear };
}
