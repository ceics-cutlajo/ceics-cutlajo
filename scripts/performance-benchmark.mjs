/** Benchmark HTTP autenticado contra next start y Supabase sintético local. */
import fs from "node:fs/promises";
const origin = "http://127.0.0.1:4318";
const backend = "http://127.0.0.1:4319";
const role = process.env.BENCH_ROLE ?? "presidente";
const session = await (
  await fetch(`${backend}/test/session?role=${role}`)
).json();
const cookie = `sb-127-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
const paths =
  role === "investigador"
    ? [
        "/dashboard",
        "/protocolo/00000000-0000-4000-8000-000000001029/editar",
        "/comite/calendario",
        "/normatividad",
        "/requisitos",
      ]
    : [
        "/presidencia",
        "/comite/bandeja",
        "/comite/protocolo/00000000-0000-4000-8000-000000001000",
        "/presidencia/actas",
        "/comite/calendario",
        "/normatividad",
        "/requisitos",
        "/transparencia",
      ];
const report = [];
for (const path of paths) {
  const runs = [];
  for (let i = 0; i < 4; i++) {
    await fetch(`${backend}/test/reset`);
    const start = performance.now();
    const response = await fetch(origin + path, {
      headers: { cookie },
      redirect: "manual",
    });
    const ttfb = performance.now() - start;
    const body = await response.text();
    const total = performance.now() - start;
    const calls = await (await fetch(`${backend}/test/calls`)).json();
    if (
      response.status !== 200 ||
      !body.includes("<main") ||
      body.includes("NEXT_REDIRECT") ||
      body.includes("data-dgst=") ||
      body.includes("An error occurred in the Server Components render")
    )
      throw new Error(
        `${path}: ${response.status} ${response.headers.get("location") ?? ""}`,
      );
    if (
      role === "investigador" &&
      path === "/comite/calendario" &&
      (body.includes("PIN-SOLO-COMITE") ||
        body.includes("ORDEN-INTERNA-SINTETICA"))
    )
      throw new Error("Datos internos expuestos al investigador");
    runs.push({
      ttfbMs: Math.round(ttfb),
      totalMs: Math.round(total),
      bytes: Buffer.byteLength(body),
      calls: calls.length,
      auth: calls.filter((c) => c.path.includes("/auth/")).length,
    });
  }
  const median = (key) =>
    [...runs.slice(1)].sort((a, b) => a[key] - b[key])[1][key];
  report.push({
    path,
    cold: runs[0],
    warm: {
      ttfbMs: median("ttfbMs"),
      totalMs: median("totalMs"),
      bytes: median("bytes"),
      calls: median("calls"),
      auth: median("auth"),
    },
  });
}
console.log(JSON.stringify({ role, fixtureRttMs: 40, report }, null, 2));
if (process.argv[2])
  await fs.writeFile(
    process.argv[2],
    JSON.stringify({ role, fixtureRttMs: 40, report }, null, 2) + "\n",
  );
