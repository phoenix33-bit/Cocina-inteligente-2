import { createClient } from "npm:@supabase/supabase-js@2.89.0";

// All privileged credentials are injected by Supabase, never sent to the browser.
function envKey(plural: string, legacy: string): string {
  try { const key = JSON.parse(Deno.env.get(plural) || "{}").default; if (key) return key; } catch { /* use legacy */ }
  return Deno.env.get(legacy) || "";
}
const url = Deno.env.get("SUPABASE_URL") || "";
const secret = envKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
const publishable = envKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
const redirect = Deno.env.get("KITCHEN_V09_REDIRECT_URL") || "https://cocina-inteligente-2-test-git-version-09-test-phoenix33.vercel.app/inventory-v09.html";
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(url, secret, options);
const appOrigin = new URL(redirect).origin;
const headers = {
  "Access-Control-Allow-Origin": appOrigin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};
function reply(body: object, status = 200) { return new Response(JSON.stringify(body), { status, headers }); }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The notification mailbox is independent of Auth SMTP and account permissions.
// Gmail is opt-in. Once selected, never forward a failed notice to a different inbox.
const mailbox = (Deno.env.get("KITCHEN_NOTIFY_GMAIL") || "").trim().toLowerCase();
const appPassword = (Deno.env.get("KITCHEN_NOTIFY_GMAIL_APP_PASSWORD") || "").replace(/\s/g, "");
const gmail = !!(mailbox || appPassword);
const recipient = gmail ? mailbox : (Deno.env.get("KITCHEN_NOTIFY_TO") || "").trim();
const resendKey = Deno.env.get("KITCHEN_NOTIFY_RESEND_KEY");
const sender = Deno.env.get("KITCHEN_NOTIFY_FROM");
const configured = gmail
  ? /^[a-z0-9.]+@gmail\.com$/.test(mailbox) && /^[a-zA-Z0-9]{16}$/.test(appPassword)
  : !!(resendKey && sender && /^[^@\s,;<>]+@[^@\s,;<>]+$/.test(recipient));
const route = {
  configured, channel: gmail ? "Gmail" : "Resend",
  destination: configured ? recipient.replace(/^([^@]{1,3})[^@]*@/, "$1…@") : "",
};

type Notice = { status: "not_configured" | "failed" | "sent"; provider?: string; problem?: string };
async function sendNotice(requestId?: string): Promise<Notice> {
  if (!configured) return { status: "not_configured" };
  const subject = requestId ? "Kitchen Stock Control: nueva solicitud de acceso" : "Kitchen Stock Control TEST · Prueba de avisos";
  const text = requestId
    ? "Hay una solicitud de acceso pendiente. Entrá en Kitchen Stock Control y abrí Usuarios para revisarla. No se ha concedido acceso."
    : "Tu correo recibe los avisos de Kitchen Stock Control TEST. Esta prueba no creó solicitudes ni modificó permisos.";
  if (gmail) {
    try {
      const { default: mailer } = await import("npm:nodemailer@10.6.11");
      const transport = mailer.createTransport({
        host: "smtp.gmail.com", port: 465, secure: true,
        auth: { user: mailbox, pass: appPassword },
        connectionTimeout: 7000, greetingTimeout: 7000, socketTimeout: 10000,
        disableUrlAccess: true, disableFileAccess: true,
      });
      try {
        const result = await transport.sendMail({
          from: { name: "Kitchen Stock Control TEST", address: mailbox },
          to: mailbox, subject, text,
        });
        return { status: result.accepted?.length === 1 ? "sent" : "failed" };
      } finally { transport.close(); }
    } catch (error) {
      const auth = (error as { code?: string })?.code === "EAUTH";
      return { status: "failed", problem: auth
        ? "Gmail rechazó el acceso. Revisá la cuenta y la contraseña de aplicación en Supabase Test."
        : "No se pudo confirmar el envío por Gmail. Revisá el correo antes de reintentar." };
    }
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: {
        Authorization: "Bearer " + resendKey, "Content-Type": "application/json",
        "Idempotency-Key": requestId ? "access-" + requestId : "test-" + Math.floor(Date.now() / 60000),
      },
      body: JSON.stringify({ from: sender, to: [recipient], subject, text }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return { status: "failed", problem: res.status === 403
        ? "Resend rechazó el aviso. Revisá el remitente, el destino de prueba y el permiso de envío."
        : "Resend no confirmó el envío. Revisá el panel de correos." };
    }
    const message = await res.json().catch(() => null);
    return { status: "sent", provider: typeof message?.id === "string" && uuid.test(message.id) ? message.id : undefined };
  } catch { return { status: "failed" }; }
}

async function notifyAdmin(id: string) {
  const result = await sendNotice(id);
  if (result.provider) {
    const saved = await admin.rpc("kitchen_v091_delivery", {
      p_id: id, p_provider_id: result.provider, p_event: "sent",
    });
    if (!saved.error) return;
  }
  await admin.rpc("kitchen_v09_email_status", { p_id: id, p_status: result.status });
}
// On-demand lookup. Only the provider ID previously stored by this server can be used.
async function deliveryStatus(id: string, requests: { id: string; provider_id?: string }[]) {
  const provider = requests.find((r) => r.id === id)?.provider_id;
  if (!provider || !uuid.test(provider)) return reply({ error: "Este aviso no tiene identificador de seguimiento." }, 409);
  const key = Deno.env.get("KITCHEN_NOTIFY_RESEND_KEY");
  if (!key) return reply({ error: "Falta la configuración de correo." }, 503);
  try {
    const res = await fetch("https://api.resend.com/emails/" + provider, {
      headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(7000),
    });
    if (res.status === 401 || res.status === 403)
      return reply({ error: "La clave de Resend no permite consultar entregas. Se conserva el último estado." }, 502);
    if (!res.ok) return reply({ error: "Resend no pudo confirmar el estado. Inténtalo más tarde." }, 502);
    const event = await res.json();
    if (event.id !== provider || typeof event.last_event !== "string") throw Error();
    const result = await admin.rpc("kitchen_v091_delivery", {
      p_id: id, p_provider_id: provider, p_event: event.last_event,
    });
    if (result.error) throw Error();
    return reply({ ok: true });
  } catch {
    return reply({ error: "No se pudo comprobar la entrega. Se conserva el último estado." }, 502);
  }
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply({ error: "Método no permitido" }, 405);
  try {
    // Reject oversized requests before parsing (including chunked bodies).
    const reader = req.body?.getReader(); if (!reader) return reply({ error: "Datos inválidos" }, 400);
    const chunks: Uint8Array[] = []; let length = 0;
    while (true) { const { done, value } = await reader.read(); if (done) break; length += value.byteLength;
      if (length > 4096) { await reader.cancel(); return reply({ error: "Solicitud demasiado grande" }, 413); } chunks.push(value); }
    const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    let input; try { input = JSON.parse(new TextDecoder().decode(bytes)); } catch { return reply({ error: "Datos inválidos" }, 400); }
    if (!input || typeof input !== "object") return reply({ error: "Datos inválidos" }, 400);
    if (input.action === "ticket" || input.action === "request") {
      // Origin checks protect browsers. Admission and quotas are enforced separately in Postgres.
      if (req.headers.get("origin") !== appOrigin)
        return reply({ error: "Abrí la aplicación desde su dirección habitual." }, 403);
      const limit = () => reply({ error: "Hay muchas solicitudes. Vuelve a intentarlo más tarde." }, 429);
      if (input.action === "ticket") {
        const { data, error } = await admin.rpc("kitchen_v0918_ticket");
        if (error?.code === "54000") return limit();
        if (error || typeof data !== "string" || !uuid.test(data))
          return reply({ error: "Verificación no disponible." }, 503);
        return reply({ ticket: data });
      }
      if (typeof input.ticket !== "string" || !uuid.test(input.ticket))
        return reply({ error: "Reinicia la verificación." }, 409);
      if (input.website !== "") return reply({ ok: true });
      if (typeof input.name !== "string" || typeof input.email !== "string" ||
          input.name.trim().length < 2 || input.name.length > 120 || input.email.length > 254 ||
          /[\x00-\x1f\x7f]/.test(input.name + input.email) ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim()))
        return reply({ error: "Revisa el nombre y el correo." }, 400);
      const { data, error } = await admin.rpc("kitchen_v0918_request", {
        p_ticket: input.ticket, p_name: input.name.trim(), p_email: input.email.trim(),
      });
      if (error?.code === "54000") return limit();
      if (error?.code === "KC918") return reply({ error: "Reinicia la verificación." }, 409);
      if (error) return reply({ error: "No se pudo recibir la solicitud." }, error.code === "22023" ? 400 : 503);
      if (data) {
        // Only new requests return an ID. A delivery failure must not reveal request status.
        try { await notifyAdmin(data); } catch { console.warn("Notification status could not be recorded."); }
      }
      // Same response for duplicates; do not disclose accounts or request existence.
      return reply({ ok: true });
    }
    const noticeAction = input.action === "notification_config" || input.action === "notification_test";
    if (!noticeAction && (!["invite", "delivery"].includes(input.action) || typeof input.id !== "string" || !uuid.test(input.id))) return reply({ error: "Acción inválida" }, 400);
    const token = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!token || token.startsWith("sb_")) return reply({ error: "Inicia sesión como administrador" }, 401);
    const userClient = createClient(url, publishable, { ...options, global: { headers: { Authorization: "Bearer " + token } } });
    const { data: userData, error: authError } = await userClient.auth.getUser(token);
    if (authError || !userData.user) return reply({ error: "Sesión inválida" }, 401);
    // Check role in the database before claiming a request or sending email.
    const check = await userClient.rpc("kitchen_v09_admin_list");
    if (check.error) return reply({ error: "Acceso exclusivo del administrador" }, 403);
    if (input.action === "notification_config") return reply(route);
    if (input.action === "notification_test") {
      if (!configured || input.expected?.channel !== route.channel || input.expected?.destination !== route.destination)
        return reply({ error: "Revisá el destino actual antes de enviar la prueba." }, 409);
      const result = await sendNotice();
      if (result.status !== "sent") return reply({ error: result.problem || "No se pudo confirmar el envío." }, 502);
      return reply({ ...route, ok: true });
    }
    if (input.action === "delivery") return await deliveryStatus(input.id, check.data.requests);
    // Never accept a browser-supplied redirect destination. Require the verified preview URL.
    if (!redirect || !redirect.startsWith("https://") || !redirect.endsWith("/inventory-v09.html"))
      return reply({ error: "Falta configurar la URL de invitaciones de la v0.9 en Supabase Test." }, 503);
    const actor = userData.user.id;
    const claim = await userClient.rpc("kitchen_v09_claim_invite", { p_id: input.id });
    if (claim.error || !claim.data) return reply({ error: "La solicitud no está disponible." }, 409);
    const finish = (user: string | null) => admin.rpc("kitchen_v09_finish_invite", { p_id: input.id, p_actor: actor, p_user: user });
    try {
      const invite = await admin.auth.admin.inviteUserByEmail(claim.data.email, {
        redirectTo: redirect, data: { display_name: claim.data.display_name }
      });
      if (invite.error || !invite.data.user) {
        await finish(null);
        return reply({ error: "No se pudo enviar la invitación. Comprueba el correo SMTP o revisa Usuarios existentes. No se concedió acceso." }, 502);
      }
      const done = await finish(invite.data.user.id);
      if (done.error) { await finish(null); return reply({ error: "Invitación enviada, pero el acceso no se pudo habilitar. Revisa Usuarios existentes." }, 409); }
      return reply({ ok: true });
    } catch {
      await finish(null);
      return reply({ error: "No se pudo completar la invitación. Revisa la solicitud." }, 502);
    }
  } catch {
    return reply({ error: "No se pudo completar la operación." }, 500);
  }
});
