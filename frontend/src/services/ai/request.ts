import { getCurrentUserIdToken } from "@/services/firebase/auth";

export async function aiFetch(path: string, init: RequestInit = {}) {
  const token = await getCurrentUserIdToken();
  if (!token) return new Response(null, { status: 401 });
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + token);
  return fetch(path, {
    ...init,
    headers,
    signal:
      init.signal ?? AbortSignal.timeout(path.endsWith("/understand-document") ? 60_000 : 35_000),
  });
}
