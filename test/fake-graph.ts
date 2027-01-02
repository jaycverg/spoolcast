/** A stand-in for the Graph API, shaped like the replies the commands read. */

export interface Call {
  path:          string;
  url:           string;
  authorization: string | undefined;
  method:        string;
  /** The form fields of a POST. */
  body:          Record<string, string>;
}

type Route = (url: URL, authorization: string | undefined, call: Call) => unknown;

/** `routes` is keyed by the path after the version, e.g. "/me/accounts". */
export function fakeFetch(routes: Record<string, Route>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const route = url.pathname.replace(/^\/v[\d.]+/, '');
    const authorization = (init?.headers as Record<string, string> | undefined)?.['Authorization'];
    const call = {
      path: route, url: url.href, authorization,
      method: init?.method ?? 'GET',
      body: Object.fromEntries(init?.body instanceof URLSearchParams ? init.body : []),
    };
    calls.push(call);
    const handler = routes[route];
    const body = handler
      ? handler(url, authorization, call)
      : { error: { message: 'Object does not exist', code: 100, error_subcode: 33 } };
    const refused = typeof body === 'object' && body !== null && 'error' in body;
    return new Response(JSON.stringify(body), { status: refused ? 400 : 200 });
  };
  return { fetch: fetchFn as typeof fetch, calls };
}
