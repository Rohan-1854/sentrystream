import { io } from 'socket.io-client';

/** The part of a Socket.IO connection that the dashboard uses. */
export interface Live {
  on(event: string, listener: (data: any) => void): unknown;
  connect(): unknown;
  disconnect(): unknown;
  removeAllListeners(): unknown;
}

/** How the page reaches the server. The browser version in web/browser replaces both. */
export const link = {
  fetch: (path: string, init?: RequestInit): Promise<Response> => fetch(path, init),
  live: (token: () => Promise<string>): Live => io({ path: '/live', auth: (send) => { token().then((t) => send({ token: t }), () => send({})); } }),
};
