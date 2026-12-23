/** Whether a request comes from one of our own functions: they send the service role key. */
export function isServiceCall(req: Request, serviceKey: string): boolean {
  if (!serviceKey) return false;
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
  // compares in the same time whatever the difference is
  const x = new TextEncoder().encode(given), y = new TextEncoder().encode(serviceKey);
  let diff = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ (y[i % y.length] ?? 0);
  return diff === 0;
}
