// Cliente HTTP de la API.
// El access token se guarda solo en memoria (no en localStorage) para que un
// script inyectado no pueda leerlo. El refresh token viaja en una cookie
// httpOnly que el navegador envía solo a /auth.

let accessToken = null;
let refreshing = null;

export class ApiError extends Error {
  constructor(status, body) {
    super(describeError(status, body));
    this.status = status;
    this.body = body;
  }
}

function describeError(status, body) {
  const error = body?.error;
  if (!error) return `Error inesperado (${status}).`;
  const details = (error.details || [])
    .map((d) => {
      const field = (d.field || []).filter((p) => p !== "body" && p !== "query").join(".");
      return field ? `${field}: ${d.message}` : d.message;
    })
    .filter(Boolean);
  return details.length ? `${error.message} ${details.join(" · ")}` : error.message;
}

async function parse(response) {
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function hasSession() {
  return accessToken !== null;
}

export function clearSession() {
  accessToken = null;
}

/** Pide un access token nuevo usando la cookie de sesión. Devuelve true si lo obtuvo. */
export function refresh() {
  refreshing ??= fetch("/auth/refresh", { method: "POST", credentials: "same-origin" })
    .then(async (response) => {
      if (!response.ok) {
        accessToken = null;
        return false;
      }
      accessToken = (await response.json()).access_token;
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function request(path, { method = "GET", body, auth = true, retry = true } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });

  // Access token vencido: se renueva una vez y se repite la petición.
  if (response.status === 401 && auth && retry && (await refresh())) {
    return request(path, { method, body, auth, retry: false });
  }

  const data = await parse(response);
  if (!response.ok) throw new ApiError(response.status, data);
  return data;
}

export async function login(email, password) {
  const data = await request("/auth/login", {
    method: "POST",
    body: { email, password },
    auth: false,
  });
  accessToken = data.access_token;
}

export async function logout() {
  try {
    await request("/auth/logout", { method: "POST", auth: false });
  } finally {
    accessToken = null;
  }
}

export const register = (email, password) =>
  request("/auth/registro", { method: "POST", body: { email, password }, auth: false });

export const me = () => request("/auth/me");

export async function requestRecovery(email) {
  const data = await request("/auth/recuperacion", {
    method: "POST",
    body: { email },
    auth: false,
  });
  return new URL(data.reset_link, location.href).searchParams.get("token");
}

export const resetPassword = (token, password) =>
  request("/auth/restablecer", {
    method: "POST",
    body: { token, password },
    auth: false,
  });

/** Recorre todas las páginas de un listado (máximo 100 por página). */
export async function listAll(path) {
  const items = [];
  for (let pagina = 1; ; pagina++) {
    const data = await request(`${path}?pagina=${pagina}&limite=100`);
    items.push(...data.items);
    if (pagina >= data.total_paginas) return items;
  }
}
